import type { ThemeMessageRule, ThemeSetArgs, ThemeSound, ThemeStyle } from 'claude-code'

import { makeColors } from './make-colors.js'

// ── Colors: deep-space teal glass, ice-cyan light, amber for what matters ──
export const { theme: HUD_COLORS, problems: COLOR_PROBLEMS } = makeColors({
  label: 'SYS.HUD // ANNO 3025',
  only: 'dark',
  roles: { accent: '#33e4f5', danger: '#ff4d6a', success: '#3ddcb0', warning: '#ffa62b', pro: '#8f7bff' },
  dark: {
    gray: {
      anchors: {
        'surface-0': '#020a0e',
        'surface-1': '#051219',
        'surface-2': '#07171f',
        'surface-3': '#0a1d26',
        'text-primary': '#e8fdff',
        'text-secondary': '#b2e2ea',
        'text-muted': '#86bfc9',
      },
    },
    git: { added: '#3ddcb0', removed: '#ff4d6a', modified: '#ffa62b', merged: '#a99bff' },
  },
  codeTheme: { dark: 'nord' },
})

export { SCENE } from './scene'

// ── Message cards: chamfered holo-glass panels ─────────────────────────────
// Each card is a slab with two corners cut away, a glowing hairline round it, bright corner
// brackets on the cut corners and a short data rail along the top. The 96-unit drawing is sliced
// at 28: the corners draw once, the edges and middle stretch.
type Hex = `#${string}`
const holoCard = (fill: Hex, edge: Hex, bright: Hex, rail: Hex, cut: 'tl-br' | 'tr-bl'): ThemeMessageRule['fill'] => {
  const shape =
    cut === 'tl-br'
      ? { outer: 'M12 0H96V84L84 96H0V12Z', inner: 'M12.6 1.4H94.6V83.4L83.4 94.6H1.4V12.6Z' }
      : { outer: 'M0 0H84L96 12V96H12L0 84Z', inner: 'M1.4 1.4H83.4L94.6 12.6V94.6H12.6L1.4 83.4Z' }
  const brackets =
    cut === 'tl-br'
      ? [
          { d: 'M0 22V12L12 0H22V2H12.8L2 12.8V22Z', color: bright },
          { d: 'M96 74V84L84 96H74V94H83.2L94 83.2V74Z', color: bright },
        ]
      : [
          { d: 'M74 0H84L96 12V22H94V12.8L83.2 2H74Z', color: bright },
          { d: 'M22 96H12L0 84V74H2V83.2L12.8 94H22Z', color: bright },
        ]
  return {
    vector: {
      viewBox: 96,
      slice: 28,
      paths: [
        { d: shape.outer, color: edge },
        { d: shape.inner, color: fill },
        ...brackets,
        // a data rail: three short bars near the top edge
        { d: cut === 'tl-br' ? 'M18 4H24V6H18ZM26 4H28V6H26ZM30 4H31V6H30Z' : 'M72 4H78V6H72ZM68 4H70V6H68ZM65 4H66V6H65Z', color: rail },
      ],
    },
  }
}

export const HUD_STYLE: ThemeStyle = {
  Heading: { color: '#8ff8ff', fontFamily: ['mono'], fontWeight: 'semibold', letterSpacing: 2 },
  UserMessage: {
    color: '#eafcff',
    backgroundColor: '#0a2531',
    fill: holoCard('#0a2531', '#2a7f8c', '#ffb347', '#ffa62b', 'tl-br'),
    padding: 16,
    shadow: { x: 0, y: 0, blur: 22, color: '#ffa62b2e' },
  },
  AssistantMessage: {
    color: '#d8f7fb',
    backgroundColor: '#04141b',
    fill: holoCard('#04141b', '#16606b', '#5ff7ff', '#33e4f5', 'tr-bl'),
    padding: 18,
    shadow: { x: 0, y: 0, blur: 26, color: '#33e4f530' },
  },
  ToolUse: {
    color: '#9feef3',
    fontFamily: ['code'],
    backgroundColor: '#03121a',
    borderColor: '#1a6f7a',
    borderWidth: 1,
    radius: 0,
    paddingX: 10,
    shadow: { x: 0, y: 0, blur: 10, color: '#33e4f520' },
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

// The app's panels frost over the backdrop with this glass, the conversation's column among them: kept light, so
// the scene shows behind the chat. (It also frames side panes, the HUD's included; darkening it darkens the chat.)
const BACKDROP = { scene: 'sys-hud', glass: { blur: 0, tint: '#020a0e', opacity: 0.3 } } as const

// Most to least: a build or value that refuses a part still gets the rest.
export const LOOKS: readonly ThemeSetArgs[] = [
  { colors: HUD_COLORS, backdrop: BACKDROP, style: HUD_STYLE, sound: HUD_SOUND },
  { colors: HUD_COLORS, backdrop: BACKDROP, style: HUD_STYLE },
  { colors: HUD_COLORS, backdrop: BACKDROP },
  { colors: HUD_COLORS },
]
