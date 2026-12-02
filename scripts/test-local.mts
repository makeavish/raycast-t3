// Verifies Threadshuttle local T3 Code discovery, listener ownership, CLI pairing code minting,
// loopback PKCE OAuth with the default `approval-required` ceiling, and live MCP tool calls,
// always revoking its temporary token in `finally`.
import assert from "node:assert/strict";

import {
  completeLocalPairingOAuth,
  findLocalT3Cli,
  mintLocalPairingCode,
  normalizeLocalAccess,
  readLocalServer,
  verifyLocalListener,
} from "../src/lib/local.ts";
import { McpSession, isToolMissing } from "../src/lib/mcp.ts";
import { revokeToken } from "../src/lib/oauth.ts";
import type { Capabilities } from "../src/lib/types.ts";

assert.equal(process.platform, "darwin", "test:local requires macOS (lsof listener ownership verification)");
const local = readLocalServer();
assert.ok(local, "No running local T3 Code server found in server-runtime.json");
assert.equal(await verifyLocalListener(local), true, "Recorded PID must own the local TCP listener");

const cli = findLocalT3Cli(local.baseDir);
assert.ok(cli, `No local t3 CLI found under ${local.baseDir}`);
console.log("local server:", local.origin, "pid:", local.pid, "cli:", cli);

const defaultAccess = normalizeLocalAccess(undefined);
assert.equal(defaultAccess, "approval-required", "Default Local Access must be approval-required");

const pairingCode = await mintLocalPairingCode(local.baseDir);
assert.ok(pairingCode, "mintLocalPairingCode returned undefined");

const token = await completeLocalPairingOAuth({
  origin: local.origin,
  pairingCode,
  access: defaultAccess,
});

const session = new McpSession(`${local.origin}/mcp`, token.accessToken);
try {
  assert.ok(token.accessToken.length > 0, "Expected non-empty accessToken");
  console.log(
    "Threadshuttle local OAuth OK: access=",
    defaultAccess,
    "scope=",
    token.scope,
    "expiresIn=",
    token.expiresIn,
  );

  const env = await session.call<{ environmentId: string; label: string }>("t3_environment_read", {});
  const caps = await session.call<Capabilities>("orchestrator_capabilities", {});
  assert.equal(caps.runtimeMode, "approval-required", "Expected approval-required runtime ceiling");

  const links = await session
    .call<{ links: Array<{ label: string; status: string }> }>("t3_environment_links", {})
    .catch((error: unknown) => {
      if (isToolMissing(error)) return { links: [] };
      throw error;
    });
  console.log("environment:", env.label, `(${env.environmentId})`, "ceiling:", caps.runtimeMode);
  console.log("linked:", links.links.map((link) => `${link.label} [${link.status}]`).join(", ") || "none");
} finally {
  await session.close();
  const revoked = await revokeToken(local.origin, token.accessToken);
  assert.equal(revoked, true, "Expected temporary test token revocation to succeed");
  console.log("revoked temporary test token");
}
