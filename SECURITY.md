# Security Policy

> **Unofficial extension:** `raycast-t3` is an unofficial Raycast extension for T3 Code. Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

## Security Architecture

This extension communicates exclusively with T3 Code's documented MCP and OAuth endpoints. It is designed around defense-in-depth defaults so that local convenience does not weaken host or session boundaries.

### 1. Local Loopback Discovery & `lsof` PID Listener Verification

When **Remote T3 Code Address (Optional)** is left blank, the extension discovers a local T3 Code Desktop instance by reading `~/.t3/userdata/server-runtime.json`:

- Rejects missing, malformed, or dead PIDs.
- Accepts only `http://` loopback origins (`127.0.0.1`, `localhost`, or `::1`) whose URL port matches the recorded port.
- Before sending any pairing code, OAuth exchange, MCP call, or token revocation request to a local server, it runs `/usr/sbin/lsof -nP -a -p <pid> -iTCP:<port> -sTCP:LISTEN -F n` on macOS to verify that the exact recorded PID currently owns the listening TCP socket on that loopback host/port. If verification fails—or on unsupported platforms—it fails closed and refuses to transmit credentials.

### 2. Configurable Local Access Ceiling (Defaults to `full-access`)

Local zero-click pairing defaults to the `full-access` permission ceiling so local threads run with full control out of the box:

- Users can explicitly tighten the ceiling (to `auto`, `auto-accept-edits`, `approval-required`, or `read-only`) in Extension Preferences at any time.
- Changing **Local Access** revokes the previous grant and mints a fresh token at the new ceiling.
- Tool permission approvals cannot be granted over MCP; when running below `full-access`, approvals still happen directly inside T3 Code.

### 3. SHA-256 Digest-Bound Ceiling Markers

Every local grant records a ceiling marker binding the grant source (`cli` or `browser`), the requested access level, and a SHA-256 digest of the access token:

- Tokens without a matching digest-bound marker are rejected and revoked rather than reused.
- When `read-only` is selected, any token carrying the `orchestration:operate` write scope is immediately revoked and rejected.
- Without the local `t3` CLI, browser OAuth fallback only permits ceilings that can be verified from OAuth scope (`read-only` or `full-access`) rather than assuming an unverified intermediate ceiling.

### 4. Strict Mode + Origin Keychain Isolation

- Raycast OAuth Keychain entries, in-memory MCP sessions, and cache namespaces are strictly scoped by connection mode (`local` vs `remote`) and normalized server origin.
- Local and remote credentials never cross: a stopped local T3 Code Desktop instance never silently falls back to a remote server.
- All OAuth and MCP `fetch` requests set `redirect: "error"` so HTTP redirects cannot leak bearer tokens or authorization payloads to another origin.
- Remote connections require `https://` (T3 Connect or Tailscale HTTPS); plain `http://` LAN addresses cannot complete sign-in.

### 5. Persistent Disconnect

- Running **Disconnect from T3 Code** revokes the active token (only after verifying the local listener in local mode), removes stored Keychain tokens and local grant markers, invalidates active MCP sessions, and persists a disconnected state.
- Automatic local reconnection remains paused until you explicitly choose **Reconnect**.
- If T3 Code Desktop is stopped or has moved to a different loopback port, stale local credentials are deleted locally without posting bearer tokens to an unverified port.

### 6. No Link-Triggered Auto-Launch

- Raycast Quicklinks, deep links, and root-search prompt arguments only prefill the **Start Thread** draft form; they never launch a thread automatically.
- Starting a thread requires an explicit **`⌘↵`** submission from the user.
- Forms capture the server origin when opened (`expectedOrigin`) and reject dispatch if the target server changes before submission or mid-retry.
- Launch requests include a deterministic idempotency key (`clientRequestId`) derived from a per-form nonce and request digest to prevent accidental duplicate launches.

### 7. No Direct Writes to `~/.t3/userdata`

- `raycast-t3` only performs a read-only lookup of `~/.t3/userdata/server-runtime.json` for local discovery and invokes the sanctioned local `t3` CLI (`~/.t3/bin/t3 auth pairing create --json --ttl 2m ...`) to mint a short-lived one-time pairing code.
- It never opens, queries, or writes to `~/.t3/userdata` SQLite databases or internal application state files.

---

## Reporting a Vulnerability

Please report security vulnerabilities privately through **GitHub Security Advisories**:

- Open a private advisory at [github.com/saphid/raycast-t3/security/advisories/new](https://github.com/saphid/raycast-t3/security/advisories/new).

Please **do not** file public GitHub issues for suspected security vulnerabilities.

### What to Include

- A concise description of the issue and potential impact.
- Exact reproduction steps or a minimal proof of concept.
- Affected version/commit and macOS / Raycast / T3 Code environment details (with any secrets or private hostnames redacted).

### Response Expectations

- Maintainers aim to acknowledge private reports within **3 business days**.
- Validated issues are patched and disclosed responsibly once a fix is released.
