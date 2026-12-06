# Flightdeck for Google Antigravity

A live **subagents sidebar plugin** for Google Antigravity, inspired by [Stephen Casella's `claude-flightdeck`](https://github.com/scasella/claude-flightdeck).

Flightdeck docks in Antigravity's right-hand auxiliary pane beside your active conversation and renders delegated subagents (`invoke_subagent` and `ConversationService` child threads) from local session transcripts — read-only, with credentials redacted and zero external network calls.

## Features

- **Subagent Cards & Auto-Swimlanes**: Side-by-side cards (up to 3 while they fit) that switch automatically to horizontal time-axis swimlanes beyond that, plus manual **Auto / Cards / Lanes** switching.
- **Live Telemetry**: Role/task title, agent type & formatted model name, latest context fill (`ctx`), summed output tokens (`out`), planner steps, status glyph (`◐` / `✓` / `✗` / `■`), and a 1 Hz live elapsed timer.
- **SVG Time-Axis Timeline**: Plots up to the 10 most recent subagents on one shared session timeline.
- **Expandable Inspector (`1`–`9` or click)**: Full task prompt, recent tool calls (`✗` errors highlighted), handback report / final answer preview, and **Open subagent chat ↗** (`toggleConversation`).
- **Subagent Activity Log**: Chronological spawns, `send_message` resumes, tool errors, and completions, auto-filtered to the expanded subagent.

## Repository Layout

- `src/types.ts` — Shared strict TypeScript types (`AgentCard`, `ToolNote`, `LogLine`, `LaneGeometry`, `FlightdeckSnapshot`).
- `src/core.ts` — Pure Flightdeck functions (linear-time credential redaction, Gemini/Claude model formatter, `cardsFit`, `lanes` swimlane math, and Antigravity `transcript.jsonl` parsers).
- `src/main.mts` — Read-only `sidecar_sdk` Node backend (`GET /api/flightdeck`) with `brain/` `realpath` containment checks, mtime/inode file caching, `ConversationService` child discovery, and SHA-256 ETag polling.
- `src/web/app.ts` — Strict TypeScript browser client compiled to `flightdeck/sidecars/flightdeck_pane/app.js`.
- `flightdeck/` — Self-contained Antigravity plugin bundle (`plugin.json`, `assets/logo.svg`, `skills/flightdeck/SKILL.md`, `sidecars/flightdeck_pane/`).
- `tests/flightdeck.test.ts` — Unit test suite (`node:test`).

## Build, Verify & Install

```bash
npm install
npm run typecheck
npm run build
npm test
agy plugin validate --strict ./flightdeck
agy plugin install ./flightdeck
```

Then open **Flightdeck** from the **`+`** menu in the right-hand side panel or invoke `/flightdeck` in chat.

## License

[MIT](LICENSE). Inspired by [`scasella/claude-flightdeck`](https://github.com/scasella/claude-flightdeck) (MIT).
