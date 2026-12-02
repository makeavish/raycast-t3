# Contributing to Threadshuttle

Thanks for helping improve **Threadshuttle**!

> **Unofficial extension:** Threadshuttle is an unofficial Raycast extension for T3 Code. Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

## Prerequisites

- **Node.js 24**
- **macOS + Raycast** for interactive manual testing (unit tests, typechecking, linting, and production builds also run on Linux)

## Local Setup

```sh
git clone https://github.com/saphid/threadshuttle.git
cd threadshuttle
npm ci
```

Useful local commands:

```sh
npm run dev            # ray develop: live-reload in Raycast while editing
npm run install:local  # build and install into your local Raycast extensions directory
```

## Verification Before Opening a PR

Run the same checks that CI enforces:

```sh
npm test
npm run build          # generates raycast-env.d.ts before typecheck
npm run typecheck
npx eslint src scripts
npx prettier --check src scripts
```

If you are testing local Desktop discovery or pairing changes on macOS with T3 Code Desktop running, you can also run:

```sh
npm run test:local
```

## Guidelines

- **Keep core logic testable:** Keep pure protocol, discovery, auth, and URL logic in `src/lib/` without Raycast runtime imports where possible so `npm test` can exercise it directly in Node.
- **Preserve security invariants:**
  - Never read or write `~/.t3/userdata` SQLite databases directly.
  - Never auto-launch threads from Quicklinks, deep links, or command arguments—always require explicit user submission (`⌘↵`).
  - Keep local discovery fail-closed behind loopback + `lsof` PID listener verification and keep `approval-required` as the default local access ceiling.
  - Keep `redirect: "error"` on OAuth and MCP requests.
- **Sanitize fixtures and media:** Never commit personal email addresses, phone numbers, real machine hostnames, tokens, or screenshots containing private workspace data. Use purely fictional names (`studio-mac`, `build-box`, `billing-api`, `docs-site`).

## Trademark & Branding Boundaries

- Do **not** include official T3 Code or T3 Tools logos, icons, wordmarks, or trademarked artwork in this repository.
- Keep unofficial attribution accurate and clear: Threadshuttle is an independent project compatible with T3 Code, not an official T3 Tools, Inc. product.

## Pull Requests

- Keep pull requests focused on a single change.
- Include unit tests for bug fixes or security-sensitive changes in `scripts/test-unit.mts`.
- For UI changes, attach clean, sanitized before/after captures showing the affected Raycast views.
