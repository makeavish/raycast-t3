// Local T3 Code discovery and zero-click pairing via the desktop app's bundled `t3` CLI.
// No Raycast imports, so scripts and tests can run it directly in Node.
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { accessSync, constants as fsConstants, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { type IssuedToken, exchangeCode, registerClient } from "./oauth";

const execFileAsync = promisify(execFile);

export const LOCAL_ACCESS_LEVELS = [
  "full-access",
  "auto",
  "auto-accept-edits",
  "approval-required",
  "read-only",
] as const;

export type LocalAccess = (typeof LOCAL_ACCESS_LEVELS)[number];

export function normalizeLocalAccess(value: string | undefined): LocalAccess {
  return (LOCAL_ACCESS_LEVELS as readonly string[]).includes(value ?? "")
    ? (value as LocalAccess)
    : "approval-required";
}

export type LocalServer = {
  readonly origin: string;
  readonly hostname: string;
  readonly port: number;
  readonly pid: number;
  readonly baseDir: string;
};

export function t3HomeDir(): string {
  const configured = process.env.T3CODE_HOME?.trim();
  return configured && configured.length > 0 ? configured : path.join(os.homedir(), ".t3");
}

export function isLoopbackHost(hostname: string): boolean {
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "[::1]" || hostname === "::1";
}

export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

/**
 * Reads `~/.t3/userdata/server-runtime.json` only while its recorded server PID is alive,
 * points at loopback HTTP, and its recorded port matches the URL port.
 */
export function readLocalServer(baseDir = t3HomeDir()): LocalServer | undefined {
  const statePath = path.join(baseDir, "userdata", "server-runtime.json");
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(statePath, "utf8"));
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const record = parsed as { pid?: unknown; origin?: unknown; port?: unknown };
  if (typeof record.pid !== "number" || !isProcessAlive(record.pid)) return undefined;
  if (typeof record.origin !== "string" || record.origin.trim() === "") return undefined;
  if (typeof record.port !== "number" || !Number.isInteger(record.port)) return undefined;
  let url: URL;
  try {
    url = new URL(record.origin);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" || !isLoopbackHost(url.hostname)) return undefined;
  const urlPort = Number(url.port);
  if (!Number.isInteger(urlPort) || urlPort <= 0 || urlPort > 65535 || urlPort !== record.port) return undefined;
  return { origin: url.origin, hostname: url.hostname, port: urlPort, pid: record.pid, baseDir };
}

/** Pure parser for `lsof -nP -F n` output; checks that the PID listens on the recorded loopback host/port. */
export function matchesLsofListenerOutput(stdout: string, local: Pick<LocalServer, "hostname" | "port">): boolean {
  const portSuffix = `:${local.port}`;
  const allowedHosts = new Set<string>(["*", local.hostname]);
  if (local.hostname === "localhost") {
    allowedHosts.add("127.0.0.1");
    allowedHosts.add("[::1]");
  }
  return stdout.split(/\r?\n/).some((line) => {
    if (!line.startsWith("n")) return false;
    const addr = line.slice(1);
    if (!addr.endsWith(portSuffix)) return false;
    const host = addr.slice(0, -portSuffix.length);
    return allowedHosts.has(host);
  });
}

/**
 * Verifies that `local.pid` actually owns a TCP listener on `local.port` before sending
 * credentials or pairing codes to `local.origin`. Fails closed on unsupported platforms.
 */
export async function verifyLocalListener(local: LocalServer): Promise<boolean> {
  if (!isProcessAlive(local.pid)) return false;
  if (process.platform !== "darwin") return false;
  try {
    const { stdout } = await execFileAsync(
      "/usr/sbin/lsof",
      ["-nP", "-a", "-p", String(local.pid), `-iTCP:${local.port}`, "-sTCP:LISTEN", "-F", "n"],
      { timeout: 5_000, maxBuffer: 64 * 1024 },
    );
    return matchesLsofListenerOutput(stdout, local);
  } catch {
    return false;
  }
}

function isExecutable(candidate: string): boolean {
  try {
    accessSync(candidate, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Prefers the desktop app's own bundled `~/.t3/bin/t3` wrapper over PATH, so an older global
 * install (or Raycast's minimal PATH) never shadows the running app's CLI.
 */
export function findLocalT3Cli(baseDir = t3HomeDir()): string | undefined {
  const candidates = [
    path.join(baseDir, "bin", "t3"),
    path.join(os.homedir(), ".local", "bin", "t3"),
    "/opt/homebrew/bin/t3",
    "/usr/local/bin/t3",
    ...(process.env.PATH?.split(path.delimiter)
      .filter(Boolean)
      .map((dir) => path.join(dir, "t3")) ?? []),
  ];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (isExecutable(candidate)) return candidate;
  }
  return undefined;
}

/**
 * Mints a short-lived one-time pairing code through the sanctioned local `t3` CLI.
 * Returns `undefined` when no `t3` binary is installed so callers can fall back to browser OAuth.
 */
export async function mintLocalPairingCode(baseDir = t3HomeDir()): Promise<string | undefined> {
  const cli = findLocalT3Cli(baseDir);
  if (!cli) return undefined;
  let stdout: string;
  try {
    const result = await execFileAsync(
      cli,
      ["auth", "pairing", "create", "--json", "--ttl", "2m", "--label", "Threadshuttle"],
      {
        env: { ...process.env, T3CODE_HOME: baseDir },
        timeout: 15_000,
        maxBuffer: 256 * 1024,
      },
    );
    stdout = result.stdout;
  } catch (error) {
    const detail =
      error instanceof Error && "stderr" in error && typeof error.stderr === "string" && error.stderr.trim()
        ? error.stderr.trim()
        : error instanceof Error
          ? error.message
          : String(error);
    throw new Error(`Could not mint a local T3 Code pairing code via ${cli}: ${detail}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    throw new Error(`Unexpected output from ${cli} auth pairing create --json.`);
  }
  const credential = (parsed as { credential?: unknown } | null)?.credential;
  if (typeof credential !== "string" || credential.trim().length === 0) {
    throw new Error(`Local ${cli} returned no pairing credential.`);
  }
  return credential.trim();
}

const LOCAL_REDIRECT_URI = "http://127.0.0.1/raycast-local-callback";

/**
 * Completes the standard MCP PKCE OAuth handshake against a local T3 Code server using a
 * one-time pairing code, without opening a browser window.
 */
export async function completeLocalPairingOAuth(input: {
  origin: string;
  pairingCode: string;
  access: LocalAccess;
}): Promise<IssuedToken> {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("base64url");
  const clientId = await registerClient(input.origin, LOCAL_REDIRECT_URI);
  const authorization = {
    response_type: "code",
    client_id: clientId,
    redirect_uri: LOCAL_REDIRECT_URI,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  };
  const response = await fetch(`${input.origin}/oauth/mcp/decision`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    redirect: "error",
    body: JSON.stringify({
      authorization,
      decision: { _tag: "pairing-code", access: input.access, code: input.pairingCode },
    }),
  });
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const message = (body as { message?: string; error_description?: string } | undefined)?.message;
    throw new Error(`Local T3 Code sign-in failed (HTTP ${response.status})${message ? `: ${message}` : ""}`);
  }
  const redirectTo = (body as { redirectTo?: unknown } | undefined)?.redirectTo;
  if (typeof redirectTo !== "string") {
    throw new Error("Local T3 Code sign-in returned no authorization redirect.");
  }
  const back = new URL(redirectTo);
  if (`${back.origin}${back.pathname}` !== LOCAL_REDIRECT_URI) {
    throw new Error("Local T3 Code sign-in returned an unexpected redirect URI.");
  }
  if (back.searchParams.get("state") !== state) {
    throw new Error("Local T3 Code sign-in state mismatch.");
  }
  const iss = back.searchParams.get("iss");
  if (iss && iss !== input.origin) {
    throw new Error("Local T3 Code sign-in issuer mismatch.");
  }
  const errorCode = back.searchParams.get("error");
  if (errorCode) {
    const desc = back.searchParams.get("error_description");
    throw new Error(`Local T3 Code sign-in rejected (${errorCode})${desc ? `: ${desc}` : ""}`);
  }
  const code = back.searchParams.get("code");
  if (!code) {
    throw new Error("Local T3 Code sign-in returned no authorization code.");
  }
  return exchangeCode({
    origin: input.origin,
    clientId,
    code,
    codeVerifier: verifier,
    redirectUri: LOCAL_REDIRECT_URI,
  });
}
