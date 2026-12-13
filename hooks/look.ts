import type { ThemeMessageRule, ThemeSetArgs, ThemeSound, ThemeStyle } from 'claude-code'

import { makeColors } from './make-colors.js'

// ── Colors: a dark teal console with amber accents ─────────────────────────
export const { theme: HUD_COLORS, problems: COLOR_PROBLEMS } = makeColors({
  label: 'SYS.HUD',
  only: 'dark',
  roles: { accent: '#2de2e6', danger: '#ff4d5e', success: '#3ddc97', warning: '#ffa62b', pro: '#8b5cff' },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#041013',
        'surface-1': '#06171b',
        'surface-2': '#081d22',
        'surface-3': '#0b242a',
        'text-primary': '#e6fbfc',
        'text-secondary': '#b4e0e3',
        'text-muted': '#8cc2c6',
      },
    },
    git: { added: '#3ddc97', removed: '#ff4d5e', modified: '#ffa62b', merged: '#a98cff' },
  },
  codeTheme: { dark: 'nord' },
})

// ── The moving backdrop ────────────────────────────────────────────────────
// Slow motion only: a radar sweep, a scan line, breathing blips and a
// drifting trace. Every moving part has a resting place, so the scene reads
// as finished under reduced motion. The subject sits in the corners, away
// from the words in the middle and the message box at the foot.
export const SCENE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">
<style>
.sweep { transform-origin: 0px 0px; animation: spin 7s linear infinite; }
.scan { animation: scan 11s linear infinite; }
.blip { animation: breathe 3.2s ease-in-out infinite; }
.blip2 { animation: breathe 4.1s ease-in-out infinite; }
.trace { stroke-dasharray: 14 10; animation: drift 6s linear infinite; }
.bars rect { animation: breathe 5s ease-in-out infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes scan { from { transform: translateY(-40px); } to { transform: translateY(1040px); } }
@keyframes breathe { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.85; } }
@keyframes drift { to { stroke-dashoffset: -240; } }
</style>
<defs>
<pattern id="minor" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#0b2a2f" stroke-width="1"/></pattern>
<pattern id="major" width="200" height="200" patternUnits="userSpaceOnUse"><path d="M200 0H0V200" fill="none" stroke="#0f3c43" stroke-width="1.2"/></pattern>
<radialGradient id="vignette" cx="50%" cy="50%" r="75%"><stop offset="55%" stop-color="#041013" stop-opacity="0"/><stop offset="100%" stop-color="#010607" stop-opacity="0.9"/></radialGradient>
<linearGradient id="wedge" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#2de2e6" stop-opacity="0"/><stop offset="100%" stop-color="#2de2e6" stop-opacity="0.45"/></linearGradient>
<linearGradient id="beam" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#2de2e6" stop-opacity="0"/><stop offset="50%" stop-color="#5ff7ff" stop-opacity="0.22"/><stop offset="100%" stop-color="#2de2e6" stop-opacity="0"/></linearGradient>
<linearGradient id="signal" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#ff3fd2"/><stop offset="50%" stop-color="#8b5cff"/><stop offset="100%" stop-color="#5ff7ff"/></linearGradient>
</defs>
<!-- ground and grid -->
<rect width="1600" height="1000" fill="#041013"/>
<rect width="1600" height="1000" fill="url(#minor)"/>
<rect width="1600" height="1000" fill="url(#major)"/>
<!-- scan line -->
<rect class="scan" x="0" y="0" width="1600" height="3" fill="url(#beam)"/>
<!-- radar, pinned to the lower right -->
<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1600 1000" preserveAspectRatio="xMaxYMax meet">
<g transform="translate(1430 830)" fill="none" stroke="#2de2e6">
<circle r="150" stroke-opacity="0.35"/>
<circle r="100" stroke-opacity="0.25"/>
<circle r="50" stroke-opacity="0.2"/>
<path d="M-160 0H160M0 -160V160" stroke-opacity="0.18"/>
<g class="sweep"><path d="M0 0L150 0A150 150 0 0 0 106 -106Z" fill="url(#wedge)" stroke="none"/><path d="M0 0H150" stroke="#5ff7ff" stroke-opacity="0.7"/></g>
<circle class="blip" cx="62" cy="-88" r="4" fill="#ffa62b" stroke="none"/>
<circle class="blip2" cx="-96" cy="40" r="3" fill="#5ff7ff" stroke="none"/>
<circle class="blip" cx="20" cy="118" r="3" fill="#5ff7ff" stroke="none"/>
</g>
</svg>
<!-- readout brackets and bars, pinned to the upper left -->
<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1600 1000" preserveAspectRatio="xMinYMin meet">
<g fill="none" stroke="#2de2e6" stroke-opacity="0.55" stroke-width="2">
<path d="M40 90V40H90"/><path d="M330 40H380V90"/><path d="M40 190V240H90"/><path d="M330 240H380V190"/>
</g>
<g class="bars" fill="#2de2e6">
<rect x="70" y="80" width="120" height="6" fill-opacity="0.5"/>
<rect x="70" y="100" width="210" height="6" fill-opacity="0.35" style="animation-delay: 1s"/>
<rect x="70" y="120" width="160" height="6" fill-opacity="0.45" style="animation-delay: 2s"/>
<rect x="70" y="140" width="250" height="6" fill="#ffa62b" fill-opacity="0.5" style="animation-delay: 3s"/>
<rect x="70" y="160" width="90" height="6" fill-opacity="0.35" style="animation-delay: 1.5s"/>
<rect x="70" y="180" width="190" height="6" fill-opacity="0.4" style="animation-delay: 2.5s"/>
</g>
</svg>
<!-- signal trace, pinned to the lower left -->
<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1600 1000" preserveAspectRatio="xMinYMax meet">
<path d="M40 950H420" stroke="#0f3c43" stroke-width="1"/>
<path class="trace" d="M40 950C70 950 80 915 100 915S130 980 150 980 180 905 200 905 230 960 250 960 280 930 300 930 330 970 350 970 380 940 420 950" fill="none" stroke="url(#signal)" stroke-width="2.5" stroke-opacity="0.85"/>
</svg>
<!-- frame corners on the whole window -->
<g fill="none" stroke="#1b8a90" stroke-width="2" stroke-opacity="0.6">
<path d="M12 60V12H60"/><path d="M1540 12H1588V60"/><path d="M12 940V988H60"/><path d="M1540 988H1588V940"/>
</g>
<rect width="1600" height="1000" fill="url(#vignette)"/>
</svg>`

// ── Message cards: dark glass panels with corner brackets and a soft glow ──
const bracketCard = (fill: `#${string}`, bracket: `#${string}`): ThemeMessageRule['fill'] => ({
  vector: {
    viewBox: 96,
    slice: 24,
    paths: [
      { d: 'M0 0H96V96H0Z', color: fill },
      { d: 'M0 0H14V2H2V14H0Z', color: bracket },
      { d: 'M82 0H96V14H94V2H82Z', color: bracket },
      { d: 'M0 82H2V94H14V96H0Z', color: bracket },
      { d: 'M94 82H96V96H82V94H94Z', color: bracket },
    ],
  },
})

export const HUD_STYLE: ThemeStyle = {
  Heading: { color: '#5ff7ff', fontFamily: ['mono'], fontWeight: 'semibold', letterSpacing: 1.5 },
  UserMessage: {
    color: '#e6fbfc',
    backgroundColor: '#0a2a30',
    fill: bracketCard('#0a2a30', '#ffa62b'),
    padding: 14,
    shadow: { x: 0, y: 0, blur: 18, color: '#2de2e640' },
  },
  AssistantMessage: {
    color: '#d5f6f8',
    backgroundColor: '#061a1e',
    fill: bracketCard('#061a1e', '#2de2e6'),
    padding: 16,
    shadow: { x: 0, y: 0, blur: 14, color: '#2de2e620' },
  },
  ToolUse: {
    color: '#9fe9ec',
    fontFamily: ['code'],
    backgroundColor: '#05181b',
    borderColor: '#0e4a52',
    borderWidth: 1,
    radius: 2,
    paddingX: 8,
  },
}

// ── Sound: a low console hum and short synthetic cues, all quiet ──────────
export const HUD_SOUND: ThemeSound = {
  ambience: {
    layers: [
      { wave: 'sine', notes: ['A1', 'E2'], drone: true, gain: 0.12, filter: { type: 'lowpass', hz: 380 } },
      { wave: 'pink', drone: true, gain: 0.04, filter: { type: 'lowpass', hz: 900 }, tremolo: { hz: 0.12, depth: 0.4 } },
    ],
  },
  cues: {
    send: { layers: [{ wave: 'triangle', notes: ['E6'], gain: 0.22, release: 0.12 }] },
    tool: { layers: [{ wave: 'sine', notes: ['A6'], gain: 0.1, release: 0.05 }] },
    done: { layers: [{ wave: 'bell', notes: ['E5', 'B5', 'E6'], step: 0.07, gain: 0.25, release: 0.6 }] },
    ask: { layers: [{ wave: 'triangle', notes: ['C6', 'G6'], step: 0.1, gain: 0.22, release: 0.2 }] },
    error: { layers: [{ wave: 'saw', notes: ['A3', 'E3'], step: 0.12, gain: 0.2, release: 0.25, filter: { type: 'lowpass', hz: 900 } }] },
  },
}

const BACKDROP = { scene: 'sys-hud', glass: { blur: 18, tint: '#06171b', opacity: 0.72 } } as const

// Most to least: a build or value that refuses a part still gets the rest.
export const LOOKS: readonly ThemeSetArgs[] = [
  { colors: HUD_COLORS, backdrop: BACKDROP, style: HUD_STYLE, sound: HUD_SOUND },
  { colors: HUD_COLORS, backdrop: BACKDROP, style: HUD_STYLE },
  { colors: HUD_COLORS, backdrop: BACKDROP },
  { colors: HUD_COLORS },
]
