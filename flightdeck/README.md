# Flightdeck for Google Antigravity

A live **subagents sidebar dashboard** for Google Antigravity, adapted from [Stephen Casella's `claude-flightdeck`](https://github.com/scasella/claude-flightdeck).

Flightdeck docks in Antigravity's right-hand auxiliary pane beside your active conversation and renders every delegated subagent (`invoke_subagent` and `ConversationService` child threads) from real local session transcripts — strictly read-only, with credentials masked and zero external network calls.

## What You See

- **Subagent Cards & Auto-Swimlanes**: Side-by-side cards (up to 3 while they fit) showing task/role, subagent type and model, context (`ctx`) and output (`out`) token counts, planner steps, status (`◐` running, `✓` done, `✗` failed / quota, `■` stopped), and a live ticking clock. Automatically switches to horizontal time-axis swimlanes as more subagents fan out (or toggle manually between **Auto**, **Cards**, and **Lanes**).
- **Animated Flow Connectors**: Fan-out and merge rails animate only while subagents are actively working (respecting `prefers-reduced-motion`).
- **SVG Time-Axis Timeline**: Plots up to the 10 most recent subagents on one shared session timeline from first spawn to now.
- **Expandable Subagent Inspector (`1`–`9` or click)**: Shows the full task brief, recent tool calls (`✗` errors highlighted), handback report / final answer preview, and an **Open subagent chat ↗** button that jumps directly to that subagent's thread.
- **Subagent Activity Log**: Chronological spawns, `send_message` resumes, tool errors, and completions (`done · 14s`), automatically narrowed to the selected subagent while its inspector is open.

## Setup & Usage

1. Open **Customizations > Plugins > Flightdeck** (or `[Flightdeck](customization://flightdeck)`) and toggle the **Flightdeck** sidecar on.
2. Open the panel from the **`+`** menu in the right-hand side pane (or run `/flightdeck` in chat for a one-click pill).
3. Press **`1`–`9`** (or click any card/lane) to inspect a subagent's tool calls and answer; press **`Escape`** to collapse.

## Attribution

Inspired by and adapted from [`scasella/claude-flightdeck`](https://github.com/scasella/claude-flightdeck) (MIT License).
