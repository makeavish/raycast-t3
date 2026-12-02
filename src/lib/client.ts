// Core T3 Code server resolution, token lifecycle, cache scoping, and sign-out policy.
// Pure TypeScript with injected storage/OAuth adapters so tests exercise the exact production logic.
import { createHash } from "node:crypto";

import {
  type LocalAccess,
  type LocalServer,
  completeLocalPairingOAuth,
  mintLocalPairingCode,
  normalizeLocalAccess,
  readLocalServer,
  verifyLocalListener,
} from "./local";
import { McpError, McpSession, serverOrigin } from "./mcp";
import { type IssuedToken, revokeToken } from "./oauth";

export class LocalServerNotRunningError extends Error {
  constructor() {
    super(
      "T3 Code isn't running on this Mac. Open T3 Code Desktop, or set a remote T3 Code Address in Extension Preferences.",
    );
    this.name = "LocalServerNotRunningError";
  }
}

export class LocalDisconnectedError extends Error {
  constructor() {
    super("Threadshuttle is disconnected from local T3 Code. Reconnect when ready.");
    this.name = "LocalDisconnectedError";
  }
}

export type ServerTarget =
  | { readonly kind: "local"; readonly origin: string; readonly local: LocalServer }
  | { readonly kind: "remote"; readonly origin: string };

export type StoredToken = {
  readonly accessToken: string;
  readonly expired: boolean;
  readonly scope?: string;
};

export type TokenStore = {
  getTokens(tokenKey: string, serverOrigin: string): Promise<StoredToken | undefined>;
  setTokens(tokenKey: string, serverOrigin: string, token: IssuedToken): Promise<void>;
  removeTokens(tokenKey: string, serverOrigin: string): Promise<void>;
  authorizeWithBrowser(tokenKey: string, serverOrigin: string): Promise<IssuedToken>;
};

export type KeyValueStore = {
  getItem(key: string): Promise<string | undefined>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
};

export type GenerationStore = {
  get(key: string): string | undefined;
  set(key: string, value: string): void;
};

export type ClientPreferences = {
  readonly remoteServerUrl?: string;
  readonly localAccess?: string;
  readonly openThreadsIn?: string;
};

export type McpTransport = {
  readonly accessToken: string;
  call<T>(tool: string, args: Record<string, unknown>): Promise<T>;
};

export type T3ClientDeps = {
  readonly getPreferences: () => ClientPreferences;
  readonly tokens: TokenStore;
  readonly storage: KeyValueStore;
  readonly generations: GenerationStore;
  readonly readLocalServer?: () => LocalServer | undefined;
  readonly verifyLocalListener?: (local: LocalServer) => Promise<boolean>;
  readonly mintLocalPairingCode?: (baseDir: string) => Promise<string | undefined>;
  readonly completeLocalPairingOAuth?: (input: {
    origin: string;
    pairingCode: string;
    access: LocalAccess;
  }) => Promise<IssuedToken>;
  readonly revokeToken?: (serverOrigin: string, token: string) => Promise<boolean>;
  readonly createSession?: (endpoint: string, accessToken: string) => McpTransport;
};

const LAST_LOCAL_ORIGIN_KEY = "last-local-server-origin";
const LOCAL_DISCONNECTED_KEY = "local-disconnected";
const modeKey = (mode: "local" | "remote", serverOrigin: string) => `${mode}:${serverOrigin}`;
const localAccessKey = (serverOrigin: string) => `local-access-granted:${modeKey("local", serverOrigin)}`;
const HOSTED_APP = "https://app.t3.codes";

function hasOperateScope(scope: string | undefined): boolean {
  return (scope ?? "").split(/\s+/).includes("orchestration:operate");
}

function tokenDigest(accessToken: string): string {
  return createHash("sha256").update(accessToken).digest("base64url").slice(0, 22);
}

function formatGrantMarker(source: "cli" | "browser", access: LocalAccess, accessToken: string): string {
  return `${source}:${access}:${tokenDigest(accessToken)}`;
}

export function createT3Client(deps: T3ClientDeps) {
  const readLocal = deps.readLocalServer ?? readLocalServer;
  const verifyListener = deps.verifyLocalListener ?? verifyLocalListener;
  const mintCode = deps.mintLocalPairingCode ?? mintLocalPairingCode;
  const finishLocalOAuth = deps.completeLocalPairingOAuth ?? completeLocalPairingOAuth;
  const revoke = deps.revokeToken ?? revokeToken;
  const makeSession =
    deps.createSession ?? ((endpoint: string, accessToken: string) => new McpSession(endpoint, accessToken));

  // Sessions and in-flight sign-ins are keyed by mode + origin; disconnect epochs are persisted
  // in `deps.generations` so a separate Raycast Disconnect command cancels in-flight sign-ins too.
  const sessions = new Map<string, McpTransport>();
  const signingIn = new Map<string, Promise<string>>();
  const LOCAL_CANCEL_KEY = "cancel:local";
  const cancelKey = (key: string) => `cancel:${key}`;

  function currentEpoch(mode: "local" | "remote", key: string): string {
    const targetGen = Number(deps.generations.get(cancelKey(key)) ?? "0");
    const localGen = mode === "local" ? Number(deps.generations.get(LOCAL_CANCEL_KEY) ?? "0") : 0;
    return `${targetGen}:${localGen}`;
  }

  /** Storage slot isolated by disconnect epoch so a late write from a cancelled sign-in cannot overwrite a newer grant. */
  function slotKey(mode: "local" | "remote", serverOrigin: string, epoch: string): string {
    const base = modeKey(mode, serverOrigin);
    return epoch === "0:0" ? base : `${base}#${epoch}`;
  }

  function slotAccessKey(serverOrigin: string, epoch: string): string {
    return `local-access-granted:${slotKey("local", serverOrigin, epoch)}`;
  }

  function bumpDisconnectEpoch(mode: "local" | "remote", key?: string) {
    if (mode === "local") {
      deps.generations.set(LOCAL_CANCEL_KEY, String(Number(deps.generations.get(LOCAL_CANCEL_KEY) ?? "0") + 1));
    }
    if (key) {
      deps.generations.set(cancelKey(key), String(Number(deps.generations.get(cancelKey(key)) ?? "0") + 1));
    }
  }

  function configuredAddress(): string {
    return deps.getPreferences().remoteServerUrl?.trim() ?? "";
  }

  // Blank Remote T3 Code Address is always local auto-discovery; any explicit address is always
  // remote browser OAuth. Render-time callers use `tryResolveTarget()` which never throws on an
  // invalid address; request-time callers use `resolveTarget()` which validates strictly.
  function tryResolveTarget(): ServerTarget | undefined {
    const configured = configuredAddress();
    if (!configured) {
      const local = readLocal();
      return local ? { kind: "local", origin: local.origin, local } : undefined;
    }
    try {
      return { kind: "remote", origin: serverOrigin(configured) };
    } catch {
      return undefined;
    }
  }

  function resolveTarget(): ServerTarget {
    const configured = configuredAddress();
    if (!configured) {
      const local = readLocal();
      if (!local) throw new LocalServerNotRunningError();
      return { kind: "local", origin: local.origin, local };
    }
    return { kind: "remote", origin: serverOrigin(configured) };
  }

  async function verifyTarget(target: ServerTarget): Promise<void> {
    if (target.kind !== "local") return;
    if (!(await verifyListener(target.local))) {
      throw new LocalServerNotRunningError();
    }
  }

  /** Resolved server origin for bindings (caches, presets, Quicklinks), or `undefined` when local Desktop is stopped. */
  function origin(): string | undefined {
    return tryResolveTarget()?.origin;
  }

  /** Human-readable address for metadata and toasts; never throws on invalid/stopped config. */
  function serverDisplayOrigin(): string {
    const target = tryResolveTarget();
    if (target) return target.origin;
    const configured = configuredAddress();
    return configured ? `Invalid address (${configured})` : "Local T3 Code (not running)";
  }

  function isLocalMode(): boolean {
    return configuredAddress() === "";
  }

  function cacheScope(): string {
    const target = tryResolveTarget();
    if (!target) return configuredAddress() ? "invalid-address" : "disconnected";
    const key = modeKey(target.kind, target.origin);
    const accessSuffix = target.kind === "local" ? `:${normalizeLocalAccess(deps.getPreferences().localAccess)}` : "";
    return `${key}${accessSuffix}#${deps.generations.get(key) ?? "0"}`;
  }

  function endSignIn(mode: "local" | "remote", serverOrigin: string) {
    const key = modeKey(mode, serverOrigin);
    deps.generations.set(key, String(Number(deps.generations.get(key) ?? "0") + 1));
    sessions.delete(key);
  }

  async function clearGrant(mode: "local" | "remote", serverOrigin: string, epoch?: string) {
    const base = modeKey(mode, serverOrigin);
    const activeEpoch = epoch ?? currentEpoch(mode, base);
    const slot = slotKey(mode, serverOrigin, activeEpoch);
    await deps.tokens.removeTokens(slot, serverOrigin);
    if (mode === "local") {
      await deps.storage.removeItem(slotAccessKey(serverOrigin, activeEpoch));
      if (activeEpoch === "0:0") await deps.storage.removeItem(localAccessKey(serverOrigin));
    }
    endSignIn(mode, serverOrigin);
  }

  function tokenMatchesLocalAccess(
    stored: StoredToken,
    grantedMarker: string | undefined,
    desiredAccess: LocalAccess,
  ): boolean {
    if (!grantedMarker) return false;
    if (desiredAccess === "read-only" && hasOperateScope(stored.scope)) return false;
    const digest = tokenDigest(stored.accessToken);
    if (grantedMarker === `cli:${desiredAccess}:${digest}`) return true;
    if (
      (desiredAccess === "full-access" || desiredAccess === "read-only") &&
      grantedMarker === `browser:${desiredAccess}:${digest}`
    ) {
      return true;
    }
    return false;
  }

  async function rememberLocalOrigin(serverOrigin: string) {
    const previous = await deps.storage.getItem(LAST_LOCAL_ORIGIN_KEY);
    if (previous && previous !== serverOrigin) {
      await clearGrant("local", previous);
    }
    await deps.storage.setItem(LAST_LOCAL_ORIGIN_KEY, serverOrigin);
  }

  async function isLocalDisconnected(): Promise<boolean> {
    return (await deps.storage.getItem(LOCAL_DISCONNECTED_KEY)) === "1";
  }

  async function reconnect(): Promise<void> {
    await deps.storage.removeItem(LOCAL_DISCONNECTED_KEY);
    const live = tryResolveTarget();
    if (live?.kind === "local") {
      endSignIn("local", live.origin);
    }
    const remembered = await deps.storage.getItem(LAST_LOCAL_ORIGIN_KEY);
    if (remembered && remembered !== live?.origin) {
      endSignIn("local", remembered);
    }
  }

  async function accessToken(target: ServerTarget, expectedEpoch?: string): Promise<string> {
    const key = modeKey(target.kind, target.origin);
    // Capture the persisted cancellation generation before the first await; tokens are stored
    // in epoch-scoped slots so a late write from a cancelled sign-in can never clobber a newer grant.
    const startEpoch = expectedEpoch ?? currentEpoch(target.kind, key);
    const slot = slotKey(target.kind, target.origin, startEpoch);
    const accessSlot = slotAccessKey(target.origin, startEpoch);
    const isCancelled = async () => {
      if (currentEpoch(target.kind, key) !== startEpoch) return true;
      if (target.kind === "local" && (await isLocalDisconnected())) return true;
      return currentEpoch(target.kind, key) !== startEpoch;
    };

    if (await isCancelled()) {
      throw target.kind === "local" ? new LocalDisconnectedError() : new Error("Sign-in was cancelled by Disconnect.");
    }
    await verifyTarget(target);
    const desiredAccess = normalizeLocalAccess(deps.getPreferences().localAccess);
    const stored = await deps.tokens.getTokens(slot, target.origin);

    if (stored?.accessToken && !stored.expired) {
      if (target.kind === "remote") {
        if (await isCancelled()) throw new Error("Sign-in was cancelled by Disconnect.");
        return stored.accessToken;
      }
      const grantedMarker = await deps.storage.getItem(accessSlot);
      if (tokenMatchesLocalAccess(stored, grantedMarker, desiredAccess)) {
        if (await isCancelled()) throw new LocalDisconnectedError();
        await rememberLocalOrigin(target.origin);
        if (await isCancelled()) throw new LocalDisconnectedError();
        return stored.accessToken;
      }
      await revoke(target.origin, stored.accessToken).catch(() => false);
      await clearGrant(target.kind, target.origin, startEpoch);
    } else if (stored?.accessToken) {
      await clearGrant(target.kind, target.origin, startEpoch);
    }

    const pending = signingIn.get(slot);
    if (pending) {
      await pending;
      if (await isCancelled()) {
        throw target.kind === "local"
          ? new LocalDisconnectedError()
          : new Error("Sign-in was cancelled by Disconnect.");
      }
      // Re-check stored token against our desired ceiling in case the in-flight sign-in used another ceiling.
      const after = await deps.tokens.getTokens(slot, target.origin);
      if (after?.accessToken && !after.expired) {
        if (target.kind === "remote") return after.accessToken;
        const marker = await deps.storage.getItem(accessSlot);
        if (tokenMatchesLocalAccess(after, marker, desiredAccess)) return after.accessToken;
      }
    }

    const abortIssuedToken = async (issuedToken: string, persisted: boolean) => {
      if (persisted && (await deps.tokens.getTokens(slot, target.origin))?.accessToken === issuedToken) {
        await clearGrant(target.kind, target.origin, startEpoch);
      }
      const canRevoke = target.kind === "remote" || (await verifyListener(target.local));
      if (canRevoke) await revoke(target.origin, issuedToken).catch(() => false);
      throw target.kind === "local" ? new LocalDisconnectedError() : new Error("Sign-in was cancelled by Disconnect.");
    };

    const started = (async () => {
      if (target.kind === "local") {
        await verifyTarget(target);
        if (await isCancelled()) throw new LocalDisconnectedError();
        await rememberLocalOrigin(target.origin);
        const pairingCode = await mintCode(target.local.baseDir);
        if (await isCancelled()) throw new LocalDisconnectedError();
        if (pairingCode) {
          const token = await finishLocalOAuth({
            origin: target.origin,
            pairingCode,
            access: desiredAccess,
          });
          if (await isCancelled()) await abortIssuedToken(token.accessToken, false);
          if (desiredAccess === "read-only" && hasOperateScope(token.scope)) {
            await revoke(target.origin, token.accessToken).catch(() => false);
            throw new Error("T3 Code granted write access when Local Access is set to Read only.");
          }
          await deps.tokens.setTokens(slot, target.origin, token);
          await deps.storage.setItem(accessSlot, formatGrantMarker("cli", desiredAccess, token.accessToken));
          if (await isCancelled()) await abortIssuedToken(token.accessToken, true);
          return token.accessToken;
        }
        // Without the local CLI, browser OAuth scope can only distinguish read-only vs write.
        if (desiredAccess !== "full-access" && desiredAccess !== "read-only") {
          throw new Error(
            `Local Access "${desiredAccess}" requires the local t3 CLI. Open T3 Code Desktop once to install ~/.t3/bin/t3, or pick Full access / Read only.`,
          );
        }
        if (await isCancelled()) throw new LocalDisconnectedError();
        const browserToken = await deps.tokens.authorizeWithBrowser(slot, target.origin);
        if (await isCancelled()) await abortIssuedToken(browserToken.accessToken, false);
        if (desiredAccess === "read-only" && hasOperateScope(browserToken.scope)) {
          await revoke(target.origin, browserToken.accessToken).catch(() => false);
          throw new Error(
            "Local Access is set to Read only, but the browser approval granted write access. Approve as Read only or raise Local Access.",
          );
        }
        await deps.tokens.setTokens(slot, target.origin, browserToken);
        await deps.storage.setItem(accessSlot, formatGrantMarker("browser", desiredAccess, browserToken.accessToken));
        if (await isCancelled()) await abortIssuedToken(browserToken.accessToken, true);
        return browserToken.accessToken;
      }
      if (await isCancelled()) throw new Error("Sign-in was cancelled by Disconnect.");
      const remoteToken = await deps.tokens.authorizeWithBrowser(slot, target.origin);
      if (await isCancelled()) await abortIssuedToken(remoteToken.accessToken, false);
      await deps.tokens.setTokens(slot, target.origin, remoteToken);
      if (await isCancelled()) await abortIssuedToken(remoteToken.accessToken, true);
      return remoteToken.accessToken;
    })().finally(() => {
      if (signingIn.get(slot) === started) signingIn.delete(slot);
    });

    signingIn.set(slot, started);
    return started;
  }

  async function sessionFor(target: ServerTarget, expectedEpoch?: string): Promise<McpTransport> {
    const key = modeKey(target.kind, target.origin);
    const token = await accessToken(target, expectedEpoch);
    const existing = sessions.get(key);
    if (existing?.accessToken === token) return existing;
    const session = makeSession(`${target.origin}/mcp`, token);
    sessions.set(key, session);
    return session;
  }

  /**
   * Calls a T3 Code MCP tool, signing in first when needed and retrying once on 401 only on the
   * exact same verified target. When `expectedOrigin` is supplied, rejects any target mismatch
   * before dispatch.
   */
  async function t3<T>(
    tool: string,
    args: Record<string, unknown> = {},
    options?: { readonly expectedOrigin?: string },
  ): Promise<T> {
    if (isLocalMode() && (await isLocalDisconnected())) {
      throw new LocalDisconnectedError();
    }
    const target = resolveTarget();
    if (options?.expectedOrigin !== undefined && target.origin !== options.expectedOrigin) {
      throw new Error("T3 Code's server changed since this form opened. Reopen it and try again.");
    }
    const key = modeKey(target.kind, target.origin);
    const startEpoch = currentEpoch(target.kind, key);
    const session = await sessionFor(target, startEpoch);
    if (currentEpoch(target.kind, key) !== startEpoch) {
      throw target.kind === "local" ? new LocalDisconnectedError() : new Error("Sign-in was cancelled by Disconnect.");
    }
    try {
      return await session.call<T>(tool, args);
    } catch (error) {
      if (!(error instanceof McpError) || error.status !== 401) throw error;
      if (currentEpoch(target.kind, key) !== startEpoch) {
        throw target.kind === "local"
          ? new LocalDisconnectedError()
          : new Error("Sign-in was cancelled by Disconnect.");
      }
      const slot = slotKey(target.kind, target.origin, startEpoch);
      if ((await deps.tokens.getTokens(slot, target.origin))?.accessToken === session.accessToken) {
        await clearGrant(target.kind, target.origin, startEpoch);
      }
      if (currentEpoch(target.kind, key) !== startEpoch) {
        throw target.kind === "local"
          ? new LocalDisconnectedError()
          : new Error("Sign-in was cancelled by Disconnect.");
      }
      if (isLocalMode() && (await isLocalDisconnected())) {
        throw new LocalDisconnectedError();
      }
      const nextTarget = resolveTarget();
      if (nextTarget.origin !== target.origin || nextTarget.kind !== target.kind) {
        throw new Error("T3 Code's server changed during sign-in. Retry the action.");
      }
      if (options?.expectedOrigin !== undefined && nextTarget.origin !== options.expectedOrigin) {
        throw new Error("T3 Code's server changed during sign-in. Retry the action.");
      }
      const retrySession = await sessionFor(nextTarget, startEpoch);
      if (currentEpoch(target.kind, key) !== startEpoch) {
        throw target.kind === "local"
          ? new LocalDisconnectedError()
          : new Error("Sign-in was cancelled by Disconnect.");
      }
      return retrySession.call<T>(tool, args);
    }
  }

  /**
   * Forgets this Mac's sign-in. Never POSTs a bearer token to an unverified/stopped local port:
   * when local Desktop is stopped or its listener is unverified, local credentials are deleted
   * and `false` is returned if a token existed. In local mode, persists disconnected state until
   * `reconnect()` is called explicitly.
   */
  async function signOut(): Promise<boolean> {
    // Reject invalid explicit remote addresses before reading or touching any local state.
    if (!isLocalMode()) {
      const target = resolveTarget();
      const key = modeKey("remote", target.origin);
      const prevEpoch = currentEpoch("remote", key);
      const prevSlot = slotKey("remote", target.origin, prevEpoch);
      bumpDisconnectEpoch("remote", key);
      const stored = await deps.tokens.getTokens(prevSlot, target.origin);
      const revoked = stored?.accessToken ? await revoke(target.origin, stored.accessToken) : true;
      await clearGrant("remote", target.origin, prevEpoch);
      return revoked;
    }

    const live = tryResolveTarget();
    const liveKey = live ? modeKey("local", live.origin) : undefined;
    const prevEpoch = live && liveKey ? currentEpoch("local", liveKey) : undefined;
    bumpDisconnectEpoch("local", liveKey);
    await deps.storage.setItem(LOCAL_DISCONNECTED_KEY, "1");

    if (live && live.kind === "local" && prevEpoch !== undefined) {
      const prevSlot = slotKey("local", live.origin, prevEpoch);
      const stored = await deps.tokens.getTokens(prevSlot, live.origin);
      let revoked = true;
      if (stored?.accessToken) {
        const canRevoke = await verifyListener(live.local);
        revoked = canRevoke ? await revoke(live.origin, stored.accessToken) : false;
      }
      await clearGrant("local", live.origin, prevEpoch);
      const remembered = await deps.storage.getItem(LAST_LOCAL_ORIGIN_KEY);
      if (remembered && remembered !== live.origin) {
        const prevRemEpoch = currentEpoch("local", modeKey("local", remembered));
        // Subtract 1 from local component since bumpDisconnectEpoch just incremented LOCAL_CANCEL_KEY.
        const [tGen, lGen] = prevRemEpoch.split(":").map(Number);
        const oldRemEpoch = `${tGen}:${Math.max(0, (lGen ?? 1) - 1)}`;
        const prevRemSlot = slotKey("local", remembered, oldRemEpoch);
        const prevStored = await deps.tokens.getTokens(prevRemSlot, remembered);
        await clearGrant("local", remembered, oldRemEpoch);
        if (prevStored?.accessToken) revoked = false;
      }
      await deps.storage.removeItem(LAST_LOCAL_ORIGIN_KEY);
      return revoked;
    }

    const remembered = await deps.storage.getItem(LAST_LOCAL_ORIGIN_KEY);
    if (!remembered) return true;
    const [tGen, lGen] = currentEpoch("local", modeKey("local", remembered)).split(":").map(Number);
    const oldEpoch = `${tGen}:${Math.max(0, (lGen ?? 1) - 1)}`;
    const oldSlot = slotKey("local", remembered, oldEpoch);
    const stored = await deps.tokens.getTokens(oldSlot, remembered);
    await clearGrant("local", remembered, oldEpoch);
    await deps.storage.removeItem(LAST_LOCAL_ORIGIN_KEY);
    return !stored?.accessToken;
  }

  function threadUrl(thread: { threadId: string; link?: string }, environmentId: string): string {
    const openIn = deps.getPreferences().openThreadsIn ?? "desktop";
    if (openIn !== "web" && environmentId && thread.threadId) {
      return `t3code://threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(thread.threadId)}`;
    }
    if (thread.link?.startsWith("https://")) return thread.link;
    return `${HOSTED_APP}/threads/${encodeURIComponent(environmentId)}/${encodeURIComponent(thread.threadId)}`;
  }

  return {
    origin,
    serverDisplayOrigin,
    isLocalMode,
    isLocalDisconnected,
    cacheScope,
    t3,
    signOut,
    reconnect,
    threadUrl,
  };
}

/** `environmentId` for a tool call: omitted for the server Raycast talks to. */
export function envArg(environmentId: string | undefined, localEnvironmentId: string | undefined) {
  return environmentId && environmentId !== localEnvironmentId ? { environmentId } : {};
}
