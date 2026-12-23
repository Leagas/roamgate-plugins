# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

`AGENTS.md` is the canonical repository guide (structure, commands, style,
testing, commits, release process); follow it. This file adds orientation that
takes several files to piece together. System contracts live in
`docs/ARCHITECTURE.md`; read the relevant section before changing a subsystem.

## What this is

Roamgate is a Web/PWA client for Herdr (a terminal/agent multiplexer). Browsers
cannot open Unix sockets or named pipes, so a Bun bridge (`server/`) connects to
Herdr's `herdr.sock` (NDJSON control) and `herdr-client.sock` (binary terminal
frames), and serves the React/Vite frontend (`web/`) over same-origin HTTP and
WebSocket. The bridge also owns auth, local/SSH runtimes, host file/Git
operations, notifications, and updates. It also ships as a Herdr plugin
(`herdr-plugin.toml`, running `./server/roamgate plugin ...`).

## Commands

```bash
bun install --frozen-lockfile     # Bun >= 1.4.4; root bun.lock is the only lockfile
bun run install-hooks             # pre-commit hook: lint + typecheck:bun
bun run dev:server                # bridge on 127.0.0.1:8788, hot reload, loopback needs no login
bun run dev:web                   # Vite on :5173, proxies /api, /ws, /login to :8788
bun run typecheck                 # run once on a fresh checkout: builds/embeds web assets
bun run typecheck:quick           # types without rebuilding assets
bun test server/src/workspace/git-diff.test.ts   # single test file
bun test <path> -t "<name pattern>"              # single test case
bun run test:quick                # full suite, 4 workers
bun run lint                      # Oxlint (.oxlintrc.json)
bun run format <paths...>         # Biome (root biome.json only)
bun run build:web                 # required for frontend-facing changes
```

Test auth flows with `NODE_ENV=production bun run start:server` (port 8787).
Process-level tests need generated web assets (`server/public`,
`server/src/public-files.gen.ts`); these and binaries are build output, never
edit or commit them.

## Layout

- `server/src/index.ts`: bridge entry point; HTTP routes, WebSocket upgrade,
  and wiring of the services below.
- `server/src/connections/`: `ConnectionManager` owns profiles and one
  `ConnectionRuntime` per profile (local or SSH). RPC/HTTP routing by
  connection ID + runtime generation lives here.
- `server/src/bridge/`: Herdr socket clients, terminal endpoint protocol
  (bincode frames, surface codecs, frame-to-ANSI), SSH tunnel/master/lanes.
- `server/src/workspace/`: files, Git (status, diff, history, actions, Last
  step snapshots), previews; local and remote (SSH) implementations.
- `server/src/agent/`: agent session discovery and transcript projection per
  agent CLI (Claude, Codex, Grok, ...).
- `server/src/assistant/`: the built-in assistant ("Ranger") drivers and its
  scheduled tasks.
- `server/src/agent-tasks/`: the Tasks panel's queue, its ClickUp gates, and
  the per-run endpoint the orchestrator reports to (`runs.ts`).
- `server/src/integrations/clickup/`: bridge-global ClickUp; reads one sprint
  and creates backlog tasks over REST with a token from `ROAMGATE_CLICKUP_TOKEN` or the browser. Update
  `integrations` in settings with `withIntegration` so one tracker never drops
  another's settings.
- `server/src/config/`, `http/`, `cli/`, `notifications/`: settings and data
  paths, auth/login/static/update endpoints, CLI subcommands, web push.
- `shared/`: types and helpers imported by both server and web (relative
  imports `../../shared/...`).
- `web/src/store.ts`: central client store (WebSocket RPC, subscriptions,
  per-connection state); `App.tsx` is the shell. Most logic modules sit flat in
  `web/src/*.ts` with `*.test.ts` beside them; UI in `web/src/components`.
- `scripts/`: release/packaging, installers, Pages site build, and repo-level
  policy tests (lint, workspaces, security workflows, release assets).
- `site/` + `docs/TUTORIAL.md`: Pages website; edit only `docs/TUTORIAL.md`
  for tutorial text.

## Key contracts (details in docs/ARCHITECTURE.md)

- RPC: browser sends `{ id, method, params }`, gets `{ id, result }` or
  `{ id, error }`; events arrive as `{ event }`. Subscribing triggers a fresh
  snapshot; it is reconciliation, not a replayable log. `lane: "background"`
  marks non-interactive requests (max four in flight per connection).
- Connection isolation: every downstream request carries a connection ID and
  runtime generation and holds a lease; stale or mismatched identities fail
  with no fallback. Browser caches/storage are scoped per connection. Auth,
  health, updates, profiles, Ranger, ClickUp and agent tasks are bridge-global.
- Terminal protocol is allowlisted per Herdr version and fails closed on
  unknown codecs; capabilities are negotiated per terminal socket.
- File access is checkout-relative with realpath/symlink escape checks;
  absolute paths are read-only browsing only. Previews are inert (sandboxed,
  CSP). Never build shell command strings from user input.

## Review priorities (from .github/copilot-instructions.md)

- Bridge correctness: socket lifecycle, reconnection/error paths, and cleanup
  of listeners, timers, and subprocesses.
- React: reuse existing store and bridge helpers; watch effect cleanup and
  stale closures over socket state.
- Security: the bridge may bind non-loopback and runs local processes; flag
  path traversal, unvalidated payloads, and command injection.
- Cross-platform: releases target linux/darwin/windows on x64 and arm64; avoid
  OS-specific assumptions in shared code.
- Styling: plain CSS with the component-name class prefix, no CSS-in-JS; see
  the style table in `CONTRIBUTING.md`.

<!-- for fetching sprint id -->
<!-- curl -H "Authorization: $CLICKUP_TOKEN" \
  https://api.clickup.com/api/v2/view/kgadq-20732 -->
