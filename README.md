# raycast-t3

**Unofficial Raycast extension for T3 Code.**

> **Unofficial extension:** Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

Website: [t3fun.saphid.app/raycast](https://t3fun.saphid.app/raycast) · Repository: [github.com/saphid/raycast-t3](https://github.com/saphid/raycast-t3)

![Start Thread prefilled from a Cmd+S Quicklink preset](docs/media/preset-draft.png)

Brings T3 Code's MCP server into Raycast so you can launch, find, reply to, and organize coding agent threads across your Mac and linked machines without leaving the keyboard.

---

## Highlights

- **Local-first Desktop auto-discovery** — Leave the remote address blank to automatically detect a running T3 Code Desktop instance on your Mac from `~/.t3/userdata/server-runtime.json`, verified against the live listening PID via `lsof`.
- **Zero-click CLI pairing** — Authenticates silently through T3 Code Desktop's bundled `~/.t3/bin/t3` CLI using a short-lived one-time pairing code and loopback PKCE OAuth. Local access defaults to `full-access` and can be dialed down in Extension Preferences.
- **Linked environments** — Switch between your Mac and any linked machines configured under **T3 Code → Settings → Labs → Linked environments**.
- **Native `t3code://` opening** — Open threads straight into T3 Code Desktop (`t3code://threads/...`), or switch to the hosted web app (`app.t3.codes`) in preferences.
- **`⌘S` draft presets** — Save any environment, project, model, effort, permission, and worktree combination as a Raycast Quicklink. Opening a preset prefills the form and focuses the prompt—nothing launches until you press `⌘↵`.
- **Persistent Disconnect** — Running **Disconnect from T3 Code** revokes the active session and pauses automatic local reconnection until you explicitly choose **Reconnect**.

---

## Requirements

- **macOS** with [Raycast](https://www.raycast.com/)
- **T3 Code Desktop** running locally on your Mac, _or_ a remote HTTPS T3 Code server (T3 Connect or Tailscale HTTPS)
- **Node.js 24** (for installing from source)

---

## Quick Install

Install the tagged release directly into Raycast from source:

```sh
git clone --branch v0.1.2 --depth 1 https://github.com/saphid/raycast-t3.git
cd raycast-t3
npm ci
npm run install:local
```

Once built, open Raycast and search for **Start Thread** or **Search Threads**.

---

## First-Thread & `⌘S` Preset Walkthrough

1. Open Raycast and run **Start Thread**.
2. With **Remote T3 Code Address (Optional)** left blank, the extension discovers your local T3 Code Desktop instance and pairs automatically at the default `full-access` ceiling.
3. Choose an **Environment** (when linked machines are configured), **Project** (or **Scratch**), **Model**, model options such as **Effort**, **Permissions**, and optional **Plan mode** or **New worktree** settings.
4. Type your prompt and press **`⌘↵`** to start and open the thread in T3 Code Desktop (or **`⇧⌘↵`** to start without opening).
5. **Save a one-keystroke preset:** Before submitting, press **`⌘S`** (**Save Settings as Quicklink**) and assign the Quicklink an alias or hotkey in Raycast. Triggering that Quicklink later opens **Start Thread** prefilled with those exact settings and places the cursor in **Prompt**—it never auto-launches without your explicit **`⌘↵`**.

> Tip: Typing a prompt directly into **Start Thread** from Raycast's root search opens the draft form with that prompt in your last-used project on the current server, waiting for **`⌘↵`**. Model, effort and permissions start at **T3 Code default**: the project's default model, else the one in T3 Code's Settings, and T3 Code's default permissions. A Quicklink keeps the exact model and permissions it was saved with.

---

## Commands

| Command | Description |
| --- | --- |
| **Start Thread** | Pick environment, project (or Scratch), model, options (such as effort), permissions, plan mode, worktree/base branch, title, and prompt. Model and permissions default to T3 Code's own settings. Save presets with `⌘S`; launch explicitly with `⌘↵`. |
| **Search Threads** | Browse **Needs Attention**, **Working**, and **Recent** threads (or switch between Active, Pinned, Snoozed, Settled, and full-text search) across linked environments. Open (`t3code://`), read conversations, send messages (`⌘M`), answer agent questions (`⇧⌘A`), interrupt, pin, settle, snooze, rename, change model, manage queued messages, and archive. |
| **Projects** | Start a thread in a project, inspect its threads or scheduled tasks, and add, clone, rename, pin, archive, or remove projects. |
| **Environments** | View this server and its linked machines with live CPU, memory, and disk load, and jump straight into any environment. |
| **Scheduled Tasks** | Run now, pause, resume, edit, create, and delete scheduled tasks. |
| **Workflows** | Follow workflow runs and steps, answer workflow questions, resume, cancel, and start runs. |
| **Set Theme** | Switch T3 Code's theme and light or dark appearance. |
| **Disconnect from T3 Code** | Revoke the active session, clear stored credentials, and pause automatic local reconnection until you explicitly **Reconnect**. |

---

## Showcase

### Search Threads Across Linked Machines

Filter by environment, spot threads needing attention at a glance, and jump straight into T3 Code Desktop via `t3code://`:

![Search Threads across studio-mac, build-box, and homelab-01](docs/media/search-threads.png)

### Read Conversations, Reply (`⌘M`), Answer Questions, and Disconnect

Read recent turns, send follow-up messages or answer pending agent questions without context-switching, and revoke your session anytime:

![Thread Conversation and Actions panel](docs/media/reply-actions.png)

---

## Local vs Remote Connection & Security

### Local Desktop (Default)

Leave **Remote T3 Code Address (Optional)** blank:

1. Reads the local loopback address from `~/.t3/userdata/server-runtime.json` only while its PID is alive and verified as the actual listening socket via `/usr/sbin/lsof`.
2. Mints a short-lived one-time pairing code through `~/.t3/bin/t3` and completes loopback PKCE OAuth without opening a browser window.
3. Defaults **Local Access** to `full-access`. You can tighten it to `auto`, `auto-accept-edits`, `approval-required`, or `read-only` in Extension Preferences; changing the ceiling revokes the old token and re-authenticates.
4. Running **Disconnect from T3 Code** revokes the active session and pauses automatic local reconnection until you explicitly click **Reconnect**.

### Remote Server (Optional)

Set **Remote T3 Code Address (Optional)** to a remote T3 Connect URL or an `https://` Tailscale address (**T3 Code → Settings → Sharing & access → MCP URL**, without `/mcp`). The first command opens T3 Code's browser PKCE approval page. Plain `http://` LAN addresses cannot complete sign-in.

### Security Highlights

- Fails closed if the local loopback PID/port listener cannot be verified via `lsof`.
- Binds local access ceilings with SHA-256 token digest markers and isolates Keychain credentials by mode + origin.
- Rejects HTTP redirects (`redirect: "error"`) on all OAuth and MCP traffic.
- Never writes directly to `~/.t3/userdata` and never auto-launches threads from links or Quicklinks.

Read the full architecture and vulnerability reporting policy in [SECURITY.md](SECURITY.md).

---

## Good to Know

- Linked machines appear once **T3 Code → Settings → Labs → Linked environments** is enabled and machines are linked.
- Workflows require **T3 Code → Settings → Labs → Workflows** on the server.
- Tool permission approvals cannot be granted over MCP—approve those in T3 Code. Agent questions can be answered directly in Raycast.
- Archived threads are restored in T3 Code.
- Creating a scheduled task requires the target project to have a default model configured.
- Quicklinks are bound to the server origin they were created on; if your server address changes, re-save the Quicklink with `⌘S`.

---

## Upgrading from the Earlier Prototype

If you previously installed the earlier local `t3-code` prototype:

1. **Re-save your Quicklinks** — Open **Start Thread**, choose your settings, and press `⌘S` to recreate any saved Quicklinks.
2. **Revoke the old grant** — Open **T3 Code → Settings → Sharing & access** and revoke the old `Raycast` grant so only your new session remains active.
3. **Remove the old local directory (optional)** — Delete `~/.config/raycast/extensions/t3-code` if the older prototype still appears in Raycast.

---

## Development

```sh
npm ci
npm test              # unit tests (local discovery, auth isolation, ceilings, URL routing)
npm run build         # production Raycast bundle build (generates raycast-env.d.ts)
npm run typecheck     # TypeScript type checking
npx eslint src scripts
npm run dev           # ray develop: live-reload while editing
npm run test:local    # verifies local discovery, CLI pairing, and live MCP calls against local T3 Code Desktop
```

See [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

---

## License & Trademark Notice

Licensed under the [MIT License](LICENSE). The MIT License applies to this extension's source code only.

`raycast-t3` is an independent, unofficial project and is not affiliated with, endorsed by, or maintained by T3 Tools, Inc. "T3 Code" and "T3 Tools" are trademarks of T3 Tools, Inc., used here solely to describe compatibility.
