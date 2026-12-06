---
name: flightdeck
description: >-
  Open or toggle the Flightdeck subagents sidebar panel in the auxiliary pane,
  or summarize the subagents spawned in the current conversation. Use when the
  user invokes /flightdeck or asks to view, open, or inspect subagents in the
  sidebar.
---

# Flightdeck Subagents Sidebar

Flightdeck provides a live subagents dashboard in the right-hand auxiliary pane
(`flightdeck/flightdeck_pane`), modeled after `scasella/claude-flightdeck`.

## Opening the Flightdeck Pane

1. Check whether the `flightdeck` plugin and its `flightdeck/flightdeck_pane`
   sidecar are enabled:
   - If the sidecar is enabled and running, emit a clickable sidecar pill so the
     user can open or toggle the sidebar immediately in one click:
     `[Flightdeck](sidecar://flightdeck/flightdeck_pane/)`
   - If the sidecar has not been enabled yet, direct the user to
     `[Flightdeck](customization://flightdeck)` (or **Customizations > Plugins >
     Flightdeck**) to toggle the **Flightdeck** sidecar on, and note that they
     can also open it anytime from the **`+`** menu in the right-hand side pane.
2. Never edit `~/.gemini/config/config.json` directly.
