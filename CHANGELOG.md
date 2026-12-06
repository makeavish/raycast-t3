# Changelog

All notable changes to **raycast-t3** (unofficial Raycast extension for T3 Code) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- **Start Thread** model now defaults to **T3 Code default**: no model is sent, so T3 Code uses the project's default model, else the one in its Settings, with that model's saved options such as effort. Previously the form picked the first favorite model it listed.
- **Start Thread** permissions default is labelled **T3 Code default** and explained in the field's info. It sends no permission mode, so T3 Code uses the project's default, else the one in its Settings, capped by the access granted to raycast-t3.
- **Start Thread** remembers only the last environment and project. Model, options, permissions, plan mode and workspace start at T3 Code's defaults each time; Quicklinks still keep the exact settings they were saved with.
- **Start Thread** with T3 Code's default model and permissions no longer waits for the model list to load before it can start.

## [0.1.2] - 2026-12-02

### Changed

- Changed default **Local Access** ceiling from `approval-required` to `full-access` (still configurable down to `auto`, `auto-accept-edits`, `approval-required`, or `read-only` in Extension Preferences).

## [0.1.1] - 2026-12-02

### Changed

- Simplified naming to plain **raycast-t3** (unofficial Raycast extension for T3 Code) across the manifest, docs, and website.
- Pointed the website and metadata to `https://t3fun.saphid.app/raycast`.

## [0.1.0] - 2026-12-02

Initial public release of the unofficial Raycast extension for T3 Code.

### Added

- **Eight Raycast commands** for steering T3 Code from the keyboard:
  - **Start Thread** — Prefillable thread creation form with environment, project (or Scratch), model, model options (e.g., effort), permissions, plan mode, worktree/base branch, and `⌘S` Quicklink draft presets.
  - **Search Threads** — Multi-machine thread browser grouped by **Needs Attention**, **Working**, and **Recent**, with Active/Pinned/Snoozed/Settled views, full-text search, conversation reading, follow-up replies (`⌘M`), agent question answering (`⇧⌘A`), interrupts, organization actions, and native `t3code://` opening.
  - **Projects** — Browse, start threads in, inspect tasks for, add, clone, rename, pin, archive, and remove projects.
  - **Environments** — Inspect the local server and linked machines with live CPU, memory, and disk load.
  - **Scheduled Tasks** — Run now, pause, resume, edit, create, and delete scheduled tasks.
  - **Workflows** — Follow workflow runs and steps, answer questions, resume, cancel, and start runs.
  - **Set Theme** — Switch T3 Code theme and light/dark appearance.
  - **Disconnect from T3 Code** — Revoke the active session, clear stored credentials, and pause automatic local reconnection until you explicitly **Reconnect**.
- **Local-first T3 Code Desktop discovery & zero-click CLI pairing** using `~/.t3/userdata/server-runtime.json`, `/usr/sbin/lsof` PID-to-port listener verification, and `~/.t3/bin/t3` short-lived one-time pairing codes exchanged over loopback PKCE OAuth.
- **Least-privilege local access default** (`approval-required`), configurable in Extension Preferences, enforced via SHA-256 digest-bound ceiling markers.
- **Remote HTTPS server support** (T3 Connect and Tailscale HTTPS) with browser PKCE OAuth and strict mode + origin Keychain isolation.
- **Draft-only Quicklinks & deep links** — `⌘S` Quicklinks and root-search prompts only prefill the Start Thread draft; explicit `⌘↵` submission is always required to launch a thread.
- **Documentation, security policy, showcase visuals, and read-only CI workflow** (`README.md`, `SECURITY.md`, `CONTRIBUTING.md`, `LICENSE`, `CHANGELOG.md`, and `.github/workflows/ci.yml`).
