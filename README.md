# hud: a sci-fi HUD for Claude Code

A Claude Code mod that turns the terminal into a sci-fi heads-up display:

- **SYS.HUD panel**: a live clock and uptime, a pixel radial gauge (tool calls, success rate), status readouts, an animated waveform, and a "SIGNAL PROCESSING" table of recent tool calls. It opens by itself on wide terminals; type `/hud` to open it any time.
- **Status strip** above the prompt: activity state, a level meter, the turn timer, tool and error counts.
- **HUD tables**: markdown tables in Claude's replies are drawn in a teal frame that pulses, with an amber scan highlight.
- **Spinner**: a teal word with an amber shine sweeping across it.
- **Backdrop**: a dot grid, corner brackets and a drifting scan line in empty space (fullscreen layout only).
- **Transcript**: tool calls get a `[ OK ]` / `[ERR ]` status column with durations, code blocks get a labeled frame, and headings become `▌ SECTION ─── ◣` bars.

In the Claude Code desktop app (Code tab):

- **Theme**: a dark teal console palette with amber accents.
- **Animated backdrops**, picked with `/hud-scene <name>`: `horizon` (a grid floor running to a glowing horizon under a drifting violet-and-cyan nebula, with shooting stars streaking down its lanes), `solar`, `margins`, `planet`, `corner` and `constellation`.
- **Message cards**: prompts and replies in dark panels with corner brackets and a soft glow.
- **Sound** (off until you press the speaker in the session's title bar): a low console hum and short cues.
- **`/hud` panel** on a near-black background: a vector gauge, the model and branch, context and usage limits, cost and live agents.

The mod sets this look each time a session starts, replacing your chosen desktop theme while it is installed.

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
