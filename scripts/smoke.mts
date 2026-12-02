// Signs in to a T3 Code server the way Threadshuttle does (register, authorize, approve with a
// pairing code, exchange), calls read-only MCP tools, and always revokes its temporary token.
// Usage:
//   npx tsx scripts/smoke.mts <origin> <pairing-code> [access] [dump-tools.json]
import { createHash, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";

import { McpSession, serverOrigin } from "../src/lib/mcp.ts";
import { RAYCAST_REDIRECT_URI, exchangeCode, registerClient, revokeToken } from "../src/lib/oauth.ts";

const [rawOrigin, pairingCode, access = "approval-required", dump] = process.argv.slice(2);
if (!rawOrigin || !pairingCode) throw new Error("usage: smoke.mts <origin> <pairing-code> [access] [dump]");
const origin = serverOrigin(rawOrigin);

const verifier = randomBytes(32).toString("base64url");
const challenge = createHash("sha256").update(verifier).digest("base64url");
const clientId = await registerClient(origin);
const authorization = {
  response_type: "code",
  client_id: clientId,
  redirect_uri: RAYCAST_REDIRECT_URI,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: randomBytes(16).toString("base64url"),
};
const authorize = await fetch(`${origin}/oauth/mcp/authorize?${new URLSearchParams(authorization)}`, {
  redirect: "manual",
});
console.log("authorize ->", authorize.status, authorize.headers.get("location")?.slice(0, 60));

const decision = await fetch(`${origin}/oauth/mcp/decision`, {
  method: "POST",
  redirect: "error",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ authorization, decision: { _tag: "pairing-code", access, code: pairingCode } }),
});
const { redirectTo } = (await decision.json()) as { redirectTo: string };
const back = new URL(redirectTo);
console.log("redirect ->", back.origin + back.pathname, [...back.searchParams.keys()].join(","));
const code = back.searchParams.get("code");
if (!code) throw new Error(`no code: ${redirectTo}`);

const token = await exchangeCode({ origin, clientId, code, codeVerifier: verifier });
console.log("token scope:", token.scope, "expires_in:", token.expiresIn);

const session = new McpSession(`${origin}/mcp`, token.accessToken);
try {
  const tools = await session.listTools();
  console.log(`${tools.length} tools:`, tools.map((tool) => tool.name).join(" "));
  if (dump) writeFileSync(dump, JSON.stringify(tools, null, 2));
  const projects = await session.call<{ projects?: unknown[] }>("t3_project_list", {});
  console.log("projects count:", projects.projects?.length ?? 0);
} finally {
  await session.close();
  const revoked = await revokeToken(origin, token.accessToken);
  if (!revoked) {
    process.exitCode = 1;
    console.error(
      `Failed to confirm revocation of the temporary token on ${origin}. Revoke it manually in T3 Code → Settings → Sharing & access.`,
    );
  } else {
    console.log("revoked temporary token: true");
  }
}
