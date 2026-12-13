# hud: a sci-fi HUD for Claude Code

A Claude Code mod that turns the terminal into a sci-fi heads-up display:

- **SYS.HUD panel**: a live clock and uptime, a pixel radial gauge (tool calls, success rate), status readouts, an animated waveform, and a "SIGNAL PROCESSING" table of recent tool calls. It opens by itself on wide terminals; type `/hud` to open it any time.
- **Status strip** above the prompt: activity state, a level meter, the turn timer, tool and error counts.
- **HUD tables**: markdown tables in Claude's replies are drawn in a teal frame that pulses, with an amber scan highlight.
- **Spinner**: a teal word with an amber shine sweeping across it.
- **Backdrop**: a dot grid, corner brackets and a drifting scan line in empty space (fullscreen layout only).

Best in a truecolor terminal (Windows Terminal, iTerm2, kitty, Ghostty, WezTerm) at 144+ columns.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install hud --marketplace Opus1no2/claude-hud
```

Answer `y` to add the marketplace, then pick a scope (user scope is first; press Enter).

From a shell:

```
claude plugin install hud --marketplace Opus1no2/claude-hud
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `Opus1no2/claude-hud`, then Add plugin.
