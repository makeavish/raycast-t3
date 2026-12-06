import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  type ClientPreferences,
  LocalDisconnectedError,
  LocalServerNotRunningError,
  type McpTransport,
  type StoredToken,
  createT3Client,
} from "../src/lib/client.ts";
import {
  type LocalServer,
  matchesLsofListenerOutput,
  normalizeLocalAccess,
  readLocalServer,
} from "../src/lib/local.ts";
import { McpError, serverOrigin } from "../src/lib/mcp.ts";
import type { IssuedToken } from "../src/lib/oauth.ts";
import { rememberedPart } from "../src/lib/preset.ts";

function makeLocal(port = 3773): LocalServer {
  return { origin: `http://127.0.0.1:${port}`, hostname: "127.0.0.1", port, pid: process.pid, baseDir: "/tmp" };
}

function makeHarness(initial?: {
  prefs?: ClientPreferences;
  local?: LocalServer;
  listenerValid?: boolean;
  mintCode?: () => Promise<string | undefined>;
  finishLocalOAuth?: (input: { origin: string; pairingCode: string; access: string }) => Promise<IssuedToken>;
  authorizeWithBrowser?: (origin: string) => Promise<IssuedToken>;
  callHandler?: (endpoint: string, token: string, tool: string, args: Record<string, unknown>) => Promise<unknown>;
}) {
  let prefs: ClientPreferences = initial?.prefs ?? {};
  let local: LocalServer | undefined = initial?.local;
  let listenerValid = initial?.listenerValid ?? true;

  const tokenMap = new Map<string, StoredToken>();
  const kv = new Map<string, string>();
  const gen = new Map<string, string>();
  const revocations: Array<{ origin: string; token: string }> = [];
  const browserAuthCalls: Array<{ tokenKey: string; origin: string }> = [];
  const localOAuthCalls: Array<{ origin: string; access: string }> = [];
  const toolCalls: Array<{ endpoint: string; token: string; tool: string }> = [];
  let verifyListenerCalls = 0;
  let mintCodeCalls = 0;

  const client = createT3Client({
    getPreferences: () => prefs,
    readLocalServer: () => local,
    verifyLocalListener: async () => {
      verifyListenerCalls += 1;
      return listenerValid;
    },
    generations: {
      get: (k) => gen.get(k),
      set: (k, v) => {
        gen.set(k, v);
      },
    },
    storage: {
      getItem: async (k) => kv.get(k),
      setItem: async (k, v) => {
        kv.set(k, v);
      },
      removeItem: async (k) => {
        kv.delete(k);
      },
    },
    tokens: {
      getTokens: async (tokenKey) => tokenMap.get(tokenKey),
      setTokens: async (tokenKey, _origin, tok) => {
        tokenMap.set(tokenKey, { accessToken: tok.accessToken, expired: false, scope: tok.scope });
      },
      removeTokens: async (tokenKey) => {
        tokenMap.delete(tokenKey);
      },
      authorizeWithBrowser: async (tokenKey, serverOrigin) => {
        browserAuthCalls.push({ tokenKey, origin: serverOrigin });
        if (initial?.authorizeWithBrowser) return initial.authorizeWithBrowser(serverOrigin);
        return {
          accessToken: `browser-tok-${serverOrigin}`,
          expiresIn: 3600,
          scope: "orchestration:read orchestration:operate",
        };
      },
    },
    mintLocalPairingCode: async () => {
      mintCodeCalls += 1;
      return initial?.mintCode ? initial.mintCode() : "pair-code-1";
    },
    completeLocalPairingOAuth: async (input) => {
      localOAuthCalls.push({ origin: input.origin, access: input.access });
      if (initial?.finishLocalOAuth) return initial.finishLocalOAuth(input);
      const scope = input.access === "read-only" ? "orchestration:read" : "orchestration:read orchestration:operate";
      return { accessToken: `cli-tok-${input.access}-${localOAuthCalls.length}`, expiresIn: 3600, scope };
    },
    revokeToken: async (o, token) => {
      revocations.push({ origin: o, token });
      return true;
    },
    createSession: (endpoint, accessToken): McpTransport => ({
      accessToken,
      async call<T>(tool: string, args: Record<string, unknown>): Promise<T> {
        toolCalls.push({ endpoint, token: accessToken, tool });
        if (initial?.callHandler) return (await initial.callHandler(endpoint, accessToken, tool, args)) as T;
        return { ok: true } as T;
      },
    }),
  });

  return {
    client,
    setPrefs: (next: ClientPreferences) => {
      prefs = next;
    },
    setLocal: (next: LocalServer | undefined) => {
      local = next;
    },
    setListenerValid: (next: boolean) => {
      listenerValid = next;
    },
    tokenMap,
    kv,
    revocations,
    browserAuthCalls,
    localOAuthCalls,
    toolCalls,
    getVerifyListenerCalls: () => verifyListenerCalls,
    getMintCodeCalls: () => mintCodeCalls,
  };
}

test("readLocalServer rejects dead PIDs, non-loopback origins, and mismatched ports", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "t3-raycast-test-"));
  try {
    mkdirSync(path.join(dir, "userdata"), { recursive: true });
    const stateFile = path.join(dir, "userdata", "server-runtime.json");

    writeFileSync(
      stateFile,
      JSON.stringify({ version: 1, pid: process.pid, port: 3773, origin: "http://127.0.0.1:3773" }),
    );
    const live = readLocalServer(dir);
    assert.deepEqual(live, {
      origin: "http://127.0.0.1:3773",
      hostname: "127.0.0.1",
      port: 3773,
      pid: process.pid,
      baseDir: dir,
    });

    // Mismatched port vs origin URL rejected
    writeFileSync(
      stateFile,
      JSON.stringify({ version: 1, pid: process.pid, port: 3774, origin: "http://127.0.0.1:3773" }),
    );
    assert.equal(readLocalServer(dir), undefined);

    // Non-loopback origin rejected
    writeFileSync(
      stateFile,
      JSON.stringify({ version: 1, pid: process.pid, port: 3773, origin: "http://192.168.1.50:3773" }),
    );
    assert.equal(readLocalServer(dir), undefined);

    // Dead PID rejected
    writeFileSync(
      stateFile,
      JSON.stringify({ version: 1, pid: 999_999_999, port: 3773, origin: "http://127.0.0.1:3773" }),
    );
    assert.equal(readLocalServer(dir), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("signOut never POSTs token when local Desktop is stopped or listener ownership fails", async () => {
  const h = makeHarness({ local: makeLocal(3773) });
  await h.client.t3("t3_environment_read");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), true);

  h.setLocal(undefined);
  const revoked = await h.client.signOut();
  assert.equal(revoked, false);
  assert.equal(h.revocations.length, 0);
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), false);

  // Also test when runtime file exists with live PID, but listener ownership verification fails
  h.setLocal(makeLocal(3773));
  await h.client.reconnect();
  await h.client.t3("t3_environment_read");
  h.setListenerValid(false);
  const revokedUnowned = await h.client.signOut();
  assert.equal(revokedUnowned, false);
  assert.equal(h.revocations.length, 0);
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), false);
});

test("local and explicit-address tokens/sessions are isolated by mode + origin", async () => {
  const h = makeHarness({ local: makeLocal(3773) });
  await h.client.t3("t3_environment_read");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), true);
  assert.equal(h.toolCalls.length, 1);

  // Explicitly configuring the same address uses remote mode and never touches the local token
  h.setPrefs({ remoteServerUrl: "http://127.0.0.1:3773" });
  h.setLocal(undefined);
  assert.equal(await h.client.signOut(), true);
  assert.equal(h.revocations.length, 0, "remote signOut must never revoke or send the local token");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), true);

  // Calling with explicit address triggers remote browser auth, never silent local CLI pairing
  await h.client.t3("t3_environment_read");
  assert.equal(h.localOAuthCalls.length, 1);
  assert.deepEqual(h.browserAuthCalls, [
    { tokenKey: "remote:http://127.0.0.1:3773#1:0", origin: "http://127.0.0.1:3773" },
  ]);
});

test("cacheScope and origin isolate port changes and disconnected state", () => {
  const h = makeHarness({ local: makeLocal(3773) });
  const scope3773 = h.client.cacheScope();
  assert.equal(h.client.origin(), "http://127.0.0.1:3773");

  h.setLocal(makeLocal(3774));
  const scope3774 = h.client.cacheScope();
  assert.equal(h.client.origin(), "http://127.0.0.1:3774");
  assert.notEqual(scope3774, scope3773);

  h.setLocal(undefined);
  assert.equal(h.client.origin(), undefined);
  assert.equal(h.client.cacheScope(), "disconnected");
});

test("local access ceiling rejects unmarked tokens, overprivileged read-only, and unverified intermediate browser fallback", async () => {
  const h = makeHarness({
    prefs: { localAccess: "read-only" },
    local: makeLocal(3773),
  });
  h.tokenMap.set("local:http://127.0.0.1:3773", {
    accessToken: "legacy-unmarked-tok",
    expired: false,
    scope: "orchestration:read orchestration:operate",
  });
  await h.client.t3("t3_environment_read");
  assert.equal(h.revocations[0]?.token, "legacy-unmarked-tok");
  assert.equal(h.localOAuthCalls[0]?.access, "read-only");

  // Browser fallback rejects write scope under read-only
  const hReadOnly = makeHarness({
    prefs: { localAccess: "read-only" },
    local: makeLocal(3773),
    mintCode: async () => undefined,
  });
  await assert.rejects(() => hReadOnly.client.t3("t3_environment_read"), /Read only/);
  assert.equal(hReadOnly.tokenMap.has("local:http://127.0.0.1:3773"), false);

  // Browser fallback refuses intermediate ceilings that OAuth scope cannot verify
  const hIntermediate = makeHarness({
    prefs: { localAccess: "approval-required" },
    local: makeLocal(3773),
    mintCode: async () => undefined,
  });
  await assert.rejects(() => hIntermediate.client.t3("t3_environment_read"), /requires the local t3 CLI/);
  assert.equal(hIntermediate.browserAuthCalls.length, 0);
});

test("expectedOrigin rejects dispatch before sending if Desktop moved ports after form opened", async () => {
  const h = makeHarness({ local: makeLocal(3774) });
  await assert.rejects(
    () => h.client.t3("t3_thread_launch", { title: "Test" }, { expectedOrigin: "http://127.0.0.1:3773" }),
    /server changed/i,
  );
  assert.equal(h.toolCalls.length, 0);
  assert.equal(h.localOAuthCalls.length, 0);
});

test("401 retry refuses to replay a mutation onto a different target if server changed mid-flight", async () => {
  let firstCall = true;
  const h = makeHarness({
    local: makeLocal(3773),
    callHandler: async () => {
      if (firstCall) {
        firstCall = false;
        h.setLocal(makeLocal(3774));
        throw new McpError("Unauthorized", 401);
      }
      return { ok: true };
    },
  });
  await assert.rejects(() => h.client.t3("t3_thread_launch", { title: "Test" }), /server changed/i);
  assert.equal(h.toolCalls.length, 1);
});

test("unverified local listener blocks MCP calls and pairing", async () => {
  const h = makeHarness({ local: makeLocal(3773), listenerValid: false });
  await assert.rejects(() => h.client.t3("t3_environment_read"), LocalServerNotRunningError);
  assert.equal(h.localOAuthCalls.length, 0);
  assert.equal(h.toolCalls.length, 0);
});

test("interleaved token/marker write cannot pair a full-access token with an approval-required marker", async () => {
  const h = makeHarness({
    prefs: { localAccess: "approval-required" },
    local: makeLocal(3773),
  });
  // First sign in as approval-required so we obtain a valid marker for tok-approval
  await h.client.t3("t3_environment_read");
  const approvalMarker = h.kv.get("local-access-granted:local:http://127.0.0.1:3773");
  assert.ok(approvalMarker?.startsWith("cli:approval-required:"));

  // Simulate an interleaved write replacing the stored token with a broader full-access token
  h.tokenMap.set("local:http://127.0.0.1:3773", {
    accessToken: "interleaved-full-access-tok",
    expired: false,
    scope: "orchestration:read orchestration:operate",
  });

  // Next call must reject the digest mismatch, revoke the mismatched token, and re-mint at approval-required
  await h.client.t3("t3_environment_read");
  assert.equal(h.revocations.length, 1);
  assert.equal(h.revocations[0]?.token, "interleaved-full-access-tok");
  assert.equal(h.localOAuthCalls.length, 2);
  assert.equal(h.localOAuthCalls[1]?.access, "approval-required");
});

test("signOut after Desktop restarts on port B clears port A token locally without sending it to B", async () => {
  const h = makeHarness({ local: makeLocal(3773) });
  await h.client.t3("t3_environment_read");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), true);

  // Desktop restarts on port 3774 before user signs out
  h.setLocal(makeLocal(3774));
  const revoked = await h.client.signOut();
  assert.equal(revoked, false, "must report local-only sign-out when prior port token could not be revoked");
  assert.equal(h.revocations.length, 0, "must never POST port 3773 token to port 3774 or unverified 3773");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), false, "prior port token must be deleted");
});

test("sign-in A -> sign-in B -> sign-out B -> revisit A clears A's old grant and mints fresh on revisit", async () => {
  const h = makeHarness({ local: makeLocal(3773) });
  await h.client.t3("t3_environment_read");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), true);

  // Move to port 3774 and run a command there: must clear port 3773's old stored token immediately
  h.setLocal(makeLocal(3774));
  await h.client.t3("t3_environment_read");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), false, "switching to B must drop A's stored token");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3774"), true);

  // Sign out on B
  assert.equal(await h.client.signOut(), true);
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3774"), false);

  // Revisit A: stays disconnected until reconnect(), then mints a brand-new token (not reusing A's old grant)
  h.setLocal(makeLocal(3773));
  await assert.rejects(() => h.client.t3("t3_environment_read"), LocalDisconnectedError);
  await h.client.reconnect();
  await h.client.t3("t3_environment_read");
  assert.equal(h.localOAuthCalls.length, 3);
  assert.equal(h.localOAuthCalls[2]?.origin, "http://127.0.0.1:3773");
});

test("matchesLsofListenerOutput handles IPv4, IPv6, wildcard, and localhost listeners", () => {
  assert.equal(matchesLsofListenerOutput("p123\nf27\nn127.0.0.1:3773\n", { hostname: "127.0.0.1", port: 3773 }), true);
  assert.equal(matchesLsofListenerOutput("p123\nf27\nn*:3773\n", { hostname: "127.0.0.1", port: 3773 }), true);
  assert.equal(matchesLsofListenerOutput("p123\nf27\nn[::1]:3773\n", { hostname: "[::1]", port: 3773 }), true);
  assert.equal(matchesLsofListenerOutput("p123\nf27\nn[::1]:3773\n", { hostname: "localhost", port: 3773 }), true);
  assert.equal(matchesLsofListenerOutput("p123\nf27\nn127.0.0.1:3773\n", { hostname: "localhost", port: 3773 }), true);
  assert.equal(matchesLsofListenerOutput("p123\nf27\nn[::1]:3773\n", { hostname: "127.0.0.1", port: 3773 }), false);
  assert.equal(matchesLsofListenerOutput("p123\nf27\nn127.0.0.1:3774\n", { hostname: "127.0.0.1", port: 3773 }), false);
});

test("threadUrl defaults to desktop t3code:// scheme and honors web preference", () => {
  const h = makeHarness();
  assert.equal(h.client.threadUrl({ threadId: "t-1" }, "env-1"), "t3code://threads/env-1/t-1");
  h.setPrefs({ openThreadsIn: "web" });
  assert.equal(h.client.threadUrl({ threadId: "t-1" }, "env-1"), "https://app.t3.codes/threads/env-1/t-1");
});

test("serverOrigin enforces HTTPS except for loopback hosts", () => {
  assert.equal(serverOrigin("https://example.com/mcp"), "https://example.com");
  assert.equal(serverOrigin("example.com"), "https://example.com");
  assert.equal(serverOrigin("localhost:3773"), "http://localhost:3773");
  assert.equal(serverOrigin("http://127.0.0.1:3773/"), "http://127.0.0.1:3773");
  assert.equal(serverOrigin("http://[::1]:3773"), "http://[::1]:3773");
  assert.throws(() => serverOrigin("http://192.168.1.50:3773"), /https:\/\//);
  assert.throws(() => serverOrigin("http://example.com"), /https:\/\//);
  assert.throws(() => serverOrigin("ftp://example.com"), /https:\/\//);
});

test("Disconnect during in-flight CLI sign-in revokes the late token and blocks dispatch", async () => {
  let resolveOAuth!: (token: IssuedToken) => void;
  const h = makeHarness({
    local: makeLocal(3773),
    finishLocalOAuth: () =>
      new Promise<IssuedToken>((resolve) => {
        resolveOAuth = resolve;
      }),
  });
  const pendingCall = h.client.t3("t3_thread_launch", { title: "Should not run" });
  // Wait a microtask so finishLocalOAuth is awaiting
  await new Promise((r) => setTimeout(r, 10));
  await h.client.signOut();
  resolveOAuth({
    accessToken: "late-cli-tok",
    expiresIn: 3600,
    scope: "orchestration:read orchestration:operate",
  });
  await assert.rejects(() => pendingCall, LocalDisconnectedError);
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), false, "late CLI token must not be stored");
  assert.equal(h.toolCalls.length, 0, "original tool call must not dispatch after Disconnect");
  assert.equal(h.revocations.at(-1)?.token, "late-cli-tok", "late CLI token must be revoked");
});

test("Disconnect during in-flight browser sign-in revokes the late token and blocks dispatch", async () => {
  let resolveBrowser!: (token: IssuedToken) => void;
  const h = makeHarness({
    prefs: { remoteServerUrl: "https://remote.example.com" },
    authorizeWithBrowser: () =>
      new Promise<IssuedToken>((resolve) => {
        resolveBrowser = resolve;
      }),
  });
  const pendingCall = h.client.t3("t3_thread_launch", { title: "Should not run" });
  await new Promise((r) => setTimeout(r, 10));
  await h.client.signOut();
  resolveBrowser({
    accessToken: "late-browser-tok",
    expiresIn: 3600,
    scope: "orchestration:read orchestration:operate",
  });
  await assert.rejects(() => pendingCall, /cancelled by Disconnect/);
  assert.equal(h.tokenMap.has("remote:https://remote.example.com"), false, "late browser token must not be stored");
  assert.equal(h.toolCalls.length, 0, "original tool call must not dispatch after Disconnect");
  assert.equal(h.revocations.at(-1)?.token, "late-browser-tok", "late browser token must be revoked");
});

test("separate Disconnect client cancels in-flight remote OAuth on first client via shared cache", async () => {
  const tokenMap = new Map<string, StoredToken>();
  const kv = new Map<string, string>();
  const gen = new Map<string, string>();
  const revocations: Array<{ origin: string; token: string }> = [];
  const toolCalls: string[] = [];
  let resolveBrowser!: (token: IssuedToken) => void;

  const shared = {
    getPreferences: () => ({ remoteServerUrl: "https://remote.example.com" }),
    generations: { get: (k: string) => gen.get(k), set: (k: string, v: string) => void gen.set(k, v) },
    storage: {
      getItem: async (k: string) => kv.get(k),
      setItem: async (k: string, v: string) => void kv.set(k, v),
      removeItem: async (k: string) => void kv.delete(k),
    },
    tokens: {
      getTokens: async (k: string) => tokenMap.get(k),
      setTokens: async (k: string, _o: string, tok: IssuedToken) =>
        void tokenMap.set(k, { accessToken: tok.accessToken, expired: false, scope: tok.scope }),
      removeTokens: async (k: string) => void tokenMap.delete(k),
      authorizeWithBrowser: () =>
        new Promise<IssuedToken>((resolve) => {
          resolveBrowser = resolve;
        }),
    },
    revokeToken: async (o: string, token: string) => {
      revocations.push({ origin: o, token });
      return true;
    },
    createSession: (_ep: string, tok: string): McpTransport => ({
      accessToken: tok,
      async call<T>(tool: string): Promise<T> {
        toolCalls.push(tool);
        return { ok: true } as T;
      },
    }),
  };

  const startThreadClient = createT3Client(shared);
  const disconnectClient = createT3Client(shared);

  const pendingCall = startThreadClient.t3("t3_thread_launch", { title: "Cross-client cancel" });
  await new Promise((r) => setTimeout(r, 10));
  await disconnectClient.signOut();

  resolveBrowser({
    accessToken: "cross-client-late-tok",
    expiresIn: 3600,
    scope: "orchestration:read orchestration:operate",
  });

  await assert.rejects(() => pendingCall, /cancelled by Disconnect/);
  assert.equal(tokenMap.has("remote:https://remote.example.com"), false);
  assert.equal(toolCalls.length, 0);
  assert.equal(revocations.at(-1)?.token, "cross-client-late-tok");
});

test("Disconnect completing while setTokens() is pending clears only that matching grant and blocks dispatch", async () => {
  const tokenMap = new Map<string, StoredToken>();
  const kv = new Map<string, string>();
  const gen = new Map<string, string>();
  const revocations: Array<{ origin: string; token: string }> = [];
  const toolCalls: string[] = [];
  let finishSetTokens!: () => void;

  const client = createT3Client({
    getPreferences: () => ({}),
    readLocalServer: () => makeLocal(3773),
    verifyLocalListener: async () => true,
    mintLocalPairingCode: async () => "pair-1",
    completeLocalPairingOAuth: async () => ({
      accessToken: "deferred-persist-tok",
      expiresIn: 3600,
      scope: "orchestration:read orchestration:operate",
    }),
    generations: { get: (k) => gen.get(k), set: (k, v) => void gen.set(k, v) },
    storage: {
      getItem: async (k) => kv.get(k),
      setItem: async (k, v) => void kv.set(k, v),
      removeItem: async (k) => void kv.delete(k),
    },
    tokens: {
      getTokens: async (k) => tokenMap.get(k),
      setTokens: (k, _o, tok) =>
        new Promise<void>((resolve) => {
          finishSetTokens = () => {
            tokenMap.set(k, { accessToken: tok.accessToken, expired: false, scope: tok.scope });
            resolve();
          };
        }),
      removeTokens: async (k) => void tokenMap.delete(k),
      authorizeWithBrowser: async () => {
        throw new Error("unexpected browser auth");
      },
    },
    revokeToken: async (o, token) => {
      revocations.push({ origin: o, token });
      return true;
    },
    createSession: (_ep, tok): McpTransport => ({
      accessToken: tok,
      async call<T>(tool: string): Promise<T> {
        toolCalls.push(tool);
        return { ok: true } as T;
      },
    }),
  });

  const pendingCall = client.t3("t3_thread_launch", { title: "Deferred setTokens race" });
  await new Promise((r) => setTimeout(r, 10));
  // Disconnect finishes while setTokens() is still pending
  await client.signOut();
  // Now the deferred setTokens() resolves and writes the token
  finishSetTokens();

  await assert.rejects(() => pendingCall, LocalDisconnectedError);
  assert.equal(tokenMap.has("local:http://127.0.0.1:3773"), false, "post-persistence check must clear cancelled grant");
  assert.equal(toolCalls.length, 0, "must not dispatch tool call after Disconnect");
  assert.equal(revocations.at(-1)?.token, "deferred-persist-tok");
});

test("invalid remote address does not throw during render-time origin/cacheScope, but rejects on t3()", async () => {
  const h = makeHarness({ prefs: { remoteServerUrl: "http://192.168.1.50:3773" } });
  assert.equal(h.client.origin(), undefined);
  assert.equal(h.client.cacheScope(), "invalid-address");
  assert.match(h.client.serverDisplayOrigin(), /Invalid address/);
  await assert.rejects(() => h.client.t3("t3_environment_read"), /https:\/\//);
});

test("remote 401 after Disconnect does not re-authorize or retry the original action", async () => {
  let rejectWith401!: () => void;
  const h = makeHarness({
    prefs: { remoteServerUrl: "https://remote.example.com" },
    callHandler: () =>
      new Promise((_resolve, reject) => {
        rejectWith401 = () => reject(new McpError("Unauthorized", 401));
      }),
  });
  // Seed an initial remote sign-in so t3() enters callHandler immediately
  h.tokenMap.set("remote:https://remote.example.com", {
    accessToken: "initial-remote-tok",
    expired: false,
    scope: "orchestration:read orchestration:operate",
  });
  const pending = h.client.t3("t3_thread_launch", { title: "No retry after disconnect" });
  await new Promise((r) => setTimeout(r, 10));
  await h.client.signOut();
  rejectWith401();
  await assert.rejects(() => pending, /cancelled by Disconnect/);
  assert.equal(h.browserAuthCalls.length, 0, "must not start fresh browser OAuth after Disconnect");
  assert.equal(h.toolCalls.length, 1, "must not retry the original tool call");
});

test("signOut with invalid remote address rejects without touching remembered local grant", async () => {
  const h = makeHarness({ local: makeLocal(3773) });
  await h.client.t3("t3_environment_read");
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), true);

  h.setPrefs({ remoteServerUrl: "http://192.168.1.50:3773" });
  await assert.rejects(() => h.client.signOut(), /https:\/\//);
  assert.equal(h.tokenMap.has("local:http://127.0.0.1:3773"), true, "must not delete remembered local token");
  assert.equal(h.kv.get("last-local-server-origin"), "http://127.0.0.1:3773");
});

test("stale setTokens() finishing after Disconnect and a new sign-in does not overwrite the new grant", async () => {
  const tokenMap = new Map<string, StoredToken>();
  const kv = new Map<string, string>();
  const gen = new Map<string, string>();
  const revocations: Array<{ origin: string; token: string }> = [];
  let oauthCount = 0;
  let finishFirstSetTokens!: () => void;

  const client = createT3Client({
    getPreferences: () => ({ remoteServerUrl: "https://remote.example.com" }),
    generations: { get: (k) => gen.get(k), set: (k, v) => void gen.set(k, v) },
    storage: {
      getItem: async (k) => kv.get(k),
      setItem: async (k, v) => void kv.set(k, v),
      removeItem: async (k) => void kv.delete(k),
    },
    tokens: {
      getTokens: async (k) => tokenMap.get(k),
      setTokens: (k, _o, tok) => {
        if (tok.accessToken === "stale-tok-1") {
          return new Promise<void>((resolve) => {
            finishFirstSetTokens = () => {
              tokenMap.set(k, { accessToken: tok.accessToken, expired: false, scope: tok.scope });
              resolve();
            };
          });
        }
        tokenMap.set(k, { accessToken: tok.accessToken, expired: false, scope: tok.scope });
        return Promise.resolve();
      },
      removeTokens: async (k) => void tokenMap.delete(k),
      authorizeWithBrowser: async () => {
        oauthCount += 1;
        return {
          accessToken: oauthCount === 1 ? "stale-tok-1" : "fresh-tok-2",
          expiresIn: 3600,
          scope: "orchestration:read orchestration:operate",
        };
      },
    },
    revokeToken: async (o, token) => {
      revocations.push({ origin: o, token });
      return true;
    },
    createSession: (_ep, tok): McpTransport => ({
      accessToken: tok,
      async call<T>(): Promise<T> {
        return { tok } as T;
      },
    }),
  });

  // Start sign-in #1 (pauses inside setTokens)
  const staleCall = client.t3("t3_environment_read");
  await new Promise((r) => setTimeout(r, 10));
  // Disconnect bumps epoch, then a new sign-in #2 completes cleanly in the new epoch slot
  await client.signOut();
  const freshResult = await client.t3<{ tok: string }>("t3_environment_read");
  assert.equal(freshResult.tok, "fresh-tok-2");

  // Now the stale setTokens() from #1 finally finishes LAST
  finishFirstSetTokens();
  await assert.rejects(() => staleCall, /cancelled by Disconnect/);
  assert.equal(revocations.at(-1)?.token, "stale-tok-1");

  // Subsequent call must still reuse fresh-tok-2 without re-authenticating
  const afterResult = await client.t3<{ tok: string }>("t3_environment_read");
  assert.equal(afterResult.tok, "fresh-tok-2");
  assert.equal(oauthCount, 2);
});

test("Disconnect completing during 401 cleanup prevents re-authentication and retry", async () => {
  const tokenMap = new Map<string, StoredToken>([
    [
      "remote:https://remote.example.com",
      { accessToken: "expired-remote-tok", expired: false, scope: "orchestration:read orchestration:operate" },
    ],
  ]);
  const kv = new Map<string, string>();
  const gen = new Map<string, string>();
  let browserPrompts = 0;
  let callCount = 0;
  let resume401Cleanup!: () => void;
  let pausedRemove = false;

  const client = createT3Client({
    getPreferences: () => ({ remoteServerUrl: "https://remote.example.com" }),
    generations: { get: (k) => gen.get(k), set: (k, v) => void gen.set(k, v) },
    storage: {
      getItem: async (k) => kv.get(k),
      setItem: async (k, v) => void kv.set(k, v),
      removeItem: async (k) => void kv.delete(k),
    },
    tokens: {
      getTokens: async (k) => tokenMap.get(k),
      setTokens: async (k, _o, tok) =>
        void tokenMap.set(k, { accessToken: tok.accessToken, expired: false, scope: tok.scope }),
      removeTokens: async (k) => {
        if (!pausedRemove) {
          pausedRemove = true;
          await new Promise<void>((resolve) => {
            resume401Cleanup = resolve;
          });
        }
        tokenMap.delete(k);
      },
      authorizeWithBrowser: async () => {
        browserPrompts += 1;
        return { accessToken: "unexpected-tok", expiresIn: 3600, scope: "orchestration:read orchestration:operate" };
      },
    },
    revokeToken: async () => true,
    createSession: (_ep, tok): McpTransport => ({
      accessToken: tok,
      async call<T>(): Promise<T> {
        callCount += 1;
        throw new McpError("Unauthorized", 401);
      },
    }),
  });

  const pending = client.t3("t3_thread_launch", { title: "Should not retry" });
  await new Promise((r) => setTimeout(r, 10));
  // Disconnect completes while 401 handler is paused inside clearGrant() -> removeTokens()
  await client.signOut();
  resume401Cleanup();

  await assert.rejects(() => pending, /cancelled by Disconnect/);
  assert.equal(browserPrompts, 0, "must not open browser OAuth after Disconnect during 401 cleanup");
  assert.equal(callCount, 1, "must not retry the original tool call");
});

test("Disconnect during delayed empty remote getTokens() opens zero browser OAuth prompts", async () => {
  const kv = new Map<string, string>();
  const gen = new Map<string, string>();
  let browserPrompts = 0;
  let resolveEmptyRead!: () => void;
  let paused = false;

  const client = createT3Client({
    getPreferences: () => ({ remoteServerUrl: "https://remote.example.com" }),
    generations: { get: (k) => gen.get(k), set: (k, v) => void gen.set(k, v) },
    storage: {
      getItem: async (k) => kv.get(k),
      setItem: async (k, v) => void kv.set(k, v),
      removeItem: async (k) => void kv.delete(k),
    },
    tokens: {
      getTokens: async () => {
        if (!paused) {
          paused = true;
          await new Promise<void>((resolve) => {
            resolveEmptyRead = resolve;
          });
        }
        return undefined;
      },
      setTokens: async () => {},
      removeTokens: async () => {},
      authorizeWithBrowser: async () => {
        browserPrompts += 1;
        return { accessToken: "should-never-open", expiresIn: 3600, scope: "orchestration:read" };
      },
    },
    revokeToken: async () => true,
  });

  const pending = client.t3("t3_environment_read");
  await new Promise((r) => setTimeout(r, 10));
  await client.signOut();
  resolveEmptyRead();

  await assert.rejects(() => pending, /cancelled by Disconnect/);
  assert.equal(browserPrompts, 0, "delayed empty getTokens() must not open browser OAuth after Disconnect");
});

test("waiting caller sharing in-flight sign-in never dispatches if Disconnect happens during its post-wait token read", async () => {
  const tokenMap = new Map<string, StoredToken>();
  const kv = new Map<string, string>();
  const gen = new Map<string, string>();
  let resolveBrowser!: (tok: IssuedToken) => void;
  let resumeWaiterRead!: () => void;
  let getCount = 0;
  let calls = 0;

  const client = createT3Client({
    getPreferences: () => ({ remoteServerUrl: "https://remote.example.com" }),
    generations: { get: (k) => gen.get(k), set: (k, v) => void gen.set(k, v) },
    storage: {
      getItem: async (k) => kv.get(k),
      setItem: async (k, v) => void kv.set(k, v),
      removeItem: async (k) => void kv.delete(k),
    },
    tokens: {
      getTokens: async (k) => {
        getCount += 1;
        // 3rd read is the waiter's post-`await pending` read
        if (getCount === 3) {
          await new Promise<void>((resolve) => {
            resumeWaiterRead = resolve;
          });
        }
        return tokenMap.get(k);
      },
      setTokens: async (k, _o, tok) =>
        void tokenMap.set(k, { accessToken: tok.accessToken, expired: false, scope: tok.scope }),
      removeTokens: async (k) => void tokenMap.delete(k),
      authorizeWithBrowser: () =>
        new Promise<IssuedToken>((resolve) => {
          resolveBrowser = resolve;
        }),
    },
    revokeToken: async () => true,
    createSession: (_ep, tok): McpTransport => ({
      accessToken: tok,
      async call<T>(): Promise<T> {
        calls += 1;
        return { ok: true } as T;
      },
    }),
  });

  const first = client.t3("t3_environment_read");
  await new Promise((r) => setTimeout(r, 10));
  const waiter = client.t3("t3_thread_launch", { title: "Waiter should not dispatch" });
  await new Promise((r) => setTimeout(r, 10));
  resolveBrowser({ accessToken: "shared-tok", expiresIn: 3600, scope: "orchestration:read orchestration:operate" });
  await first;
  assert.equal(calls, 1);

  // Disconnect completes while waiter is paused in its post-wait token read
  await client.signOut();
  resumeWaiterRead();
  await assert.rejects(() => waiter, /cancelled by Disconnect/);
  assert.equal(calls, 1, "waiting caller must not dispatch after Disconnect");
});

test("local browser fallback rechecks epoch synchronously after disconnected-flag read before opening browser", async () => {
  const kv = new Map<string, string>();
  const gen = new Map<string, string>();
  let browserPrompts = 0;
  let resumePreBrowserFlagRead!: () => void;
  let disconnectedReads = 0;

  const client = createT3Client({
    getPreferences: () => ({ localAccess: "full-access" }),
    readLocalServer: () => makeLocal(3773),
    verifyLocalListener: async () => true,
    mintLocalPairingCode: async () => undefined,
    generations: { get: (k) => gen.get(k), set: (k, v) => void gen.set(k, v) },
    storage: {
      getItem: async (k) => {
        if (k === "local-disconnected") {
          disconnectedReads += 1;
          // 5th read is the check immediately before authorizeWithBrowser()
          if (disconnectedReads === 5) {
            await new Promise<void>((resolve) => {
              resumePreBrowserFlagRead = resolve;
            });
            return undefined; // simulate stale pre-Disconnect snapshot
          }
        }
        return kv.get(k);
      },
      setItem: async (k, v) => void kv.set(k, v),
      removeItem: async (k) => void kv.delete(k),
    },
    tokens: {
      getTokens: async () => undefined,
      setTokens: async () => {},
      removeTokens: async () => {},
      authorizeWithBrowser: async () => {
        browserPrompts += 1;
        return { accessToken: "should-not-open", expiresIn: 3600, scope: "orchestration:read orchestration:operate" };
      },
    },
    revokeToken: async () => true,
  });

  const pending = client.t3("t3_environment_read");
  await new Promise((r) => setTimeout(r, 15));
  await client.signOut();
  resumePreBrowserFlagRead();
  await assert.rejects(() => pending, LocalDisconnectedError);
  assert.equal(browserPrompts, 0, "must not open browser OAuth when epoch changed during paused flag read");
});

test("default localAccess is full-access when preference is unset", async () => {
  assert.equal(normalizeLocalAccess(undefined), "full-access");
  assert.equal(normalizeLocalAccess(""), "full-access");
  assert.equal(normalizeLocalAccess("unknown-level"), "full-access");

  const h = makeHarness({ local: makeLocal(3773) });
  await h.client.t3("t3_environment_read");
  assert.equal(h.localOAuthCalls.length, 1);
  assert.equal(h.localOAuthCalls[0]?.access, "full-access");
  assert.ok(h.client.cacheScope().includes(":full-access#"));
});

test("persistent local disconnect blocks subsequent t3() calls with zero CLI/HTTP calls until reconnect()", async () => {
  const h = makeHarness({ local: makeLocal(3773) });
  await h.client.t3("t3_environment_read");
  assert.equal(h.localOAuthCalls.length, 1);
  assert.equal(h.toolCalls.length, 1);

  assert.equal(await h.client.signOut(), true);
  assert.equal(h.kv.get("local-disconnected"), "1");
  assert.equal(await h.client.isLocalDisconnected(), true);

  const verifyBefore = h.getVerifyListenerCalls();
  const mintBefore = h.getMintCodeCalls();
  const oauthBefore = h.localOAuthCalls.length;
  const browserBefore = h.browserAuthCalls.length;
  const toolsBefore = h.toolCalls.length;
  const scopeWhileDisconnected = h.client.cacheScope();

  await assert.rejects(() => h.client.t3("t3_environment_read"), LocalDisconnectedError);
  await assert.rejects(() => h.client.t3("t3_project_list"), LocalDisconnectedError);

  assert.equal(h.getVerifyListenerCalls(), verifyBefore, "must not call verifyLocalListener while disconnected");
  assert.equal(h.getMintCodeCalls(), mintBefore, "must not invoke t3 CLI while disconnected");
  assert.equal(h.localOAuthCalls.length, oauthBefore, "must not make OAuth HTTP calls while disconnected");
  assert.equal(h.browserAuthCalls.length, browserBefore, "must not open browser OAuth while disconnected");
  assert.equal(h.toolCalls.length, toolsBefore, "must not make MCP calls while disconnected");

  await h.client.reconnect();
  assert.equal(h.kv.get("local-disconnected"), undefined);
  assert.equal(await h.client.isLocalDisconnected(), false);
  assert.notEqual(h.client.cacheScope(), scopeWhileDisconnected, "reconnect() must bump local cacheScope");

  await h.client.t3("t3_environment_read");
  assert.equal(h.localOAuthCalls.length, oauthBefore + 1);
  assert.equal(h.toolCalls.length, toolsBefore + 1);
});

test("local signOut while Desktop is stopped still persists disconnect when Desktop restarts", async () => {
  const h = makeHarness({ local: undefined });
  assert.equal(await h.client.signOut(), true);
  assert.equal(h.kv.get("local-disconnected"), "1");

  h.setLocal(makeLocal(3773));
  await assert.rejects(() => h.client.t3("t3_environment_read"), LocalDisconnectedError);
  assert.equal(h.getVerifyListenerCalls(), 0);
  assert.equal(h.getMintCodeCalls(), 0);
  assert.equal(h.localOAuthCalls.length, 0);
  assert.equal(h.toolCalls.length, 0);
});

test("remote signOut does not set local disconnected state", async () => {
  const h = makeHarness({
    prefs: { remoteServerUrl: "https://remote.example.test" },
    local: makeLocal(3773),
  });
  await h.client.t3("t3_environment_read");
  assert.equal(h.browserAuthCalls.length, 1);

  assert.equal(await h.client.signOut(), true);
  assert.equal(h.kv.get("local-disconnected"), undefined);
  assert.equal(await h.client.isLocalDisconnected(), false);

  // Switching back to local mode connects normally without LocalDisconnectedError
  h.setPrefs({ remoteServerUrl: "" });
  await h.client.t3("t3_environment_read");
  assert.equal(h.localOAuthCalls.length, 1);
  assert.equal(h.localOAuthCalls[0]?.access, "full-access");
});

test("Start Thread remembers only where the last thread ran, so T3 Code's defaults apply next time", () => {
  const origin = "http://127.0.0.1:3773";
  assert.deepEqual(
    rememberedPart({
      origin,
      environmentId: "env-linked",
      projectId: "project-1",
      instanceId: "codex",
      model: "some-model",
      options: { reasoningEffort: "high" },
      runtimeMode: "auto",
      plan: true,
      workspace: "worktree",
      baseRef: "origin/main",
    }),
    { origin, environmentId: "env-linked", projectId: "project-1" },
  );
  // Scratch on this server: nothing but the server is kept.
  assert.deepEqual(rememberedPart({ origin, model: "some-model", instanceId: "codex" }), { origin });
});
