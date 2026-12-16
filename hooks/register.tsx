import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { AgentRow, LimitRow, ToolEntry, Turn, Vitals } from '../types'

import { COLOR_PROBLEMS, LOOKS, SCENE } from './look'
import { STILLS } from './stills'

// ── Clocks ─────────────────────────────────────────────────────────────────
// `tick` drives text redraws (4/s); rasters are repainted by blit at 30fps
// without any redraw.
const TICK_MS = 250
const FRAME_MS = 33
const PANE = 'hud'

const tickAtom = atom({ plugin: 'hud', key: 'tick' } as const, 0)
const toolsAtom = atom({ plugin: 'hud', key: 'tools' } as const, [] as ToolEntry[])
const turnAtom = atom({ plugin: 'hud', key: 'turn' } as const, { startedAt: null, endedAt: null } as Turn)
const sessionAtom = atom({ plugin: 'hud', key: 'sessionStartedAt' } as const, 0)
const workingAtom = atom({ plugin: 'hud', key: 'isWorking' } as const, false)
const secondAtom = atom({ plugin: 'hud', key: 'second' } as const, 0)
const NO_VITALS: Vitals = {
  model: null, branch: null, contextPercent: null, contextWindow: null, limits: [], costUsd: null, cacheExpiresAt: null,
}
const vitalsAtom = atom({ plugin: 'hud', key: 'vitals' } as const, NO_VITALS)
const agentsAtom = atom({ plugin: 'hud', key: 'agents' } as const, [] as AgentRow[])

// Each source is read on its own, so one the host cannot answer leaves the others standing.
async function refreshVitals($: EngineInterface) {
  const [usage, model, copy] = await Promise.all([
    $.session.usage().catch(() => undefined),
    $.session.model().catch(() => null),
    $.vcs.detect({ path: '.' }).catch(() => null),
  ])
  const limits: LimitRow[] = (usage?.rateLimits ?? []).map(l => ({
    kind: l.kind,
    percentUsed: l.percentUsed,
    resetsAt: l.resetsAt === undefined ? null : Date.parse(l.resetsAt),
  }))
  const next: Vitals = {
    model,
    branch: copy?.branch ?? null,
    contextPercent: usage?.context.percent ?? null,
    contextWindow: usage?.context.window ?? null,
    limits,
    costUsd: usage?.cost?.usd ?? null,
    cacheExpiresAt: usage?.promptCache?.isWarm === true ? (usage.promptCache.expiresAt ?? null) : null,
  }
  await update($, vitalsAtom, () => next).catch(() => undefined)
}

const LIVE_AGENT = new Set(['pending', 'running', 'waiting'])
async function refreshAgents($: EngineInterface) {
  const list = await $.agent.list().catch(() => [])
  const rows: AgentRow[] = list
    .filter(a => LIVE_AGENT.has(a.status))
    .map(a => ({ id: a.id, description: a.description, type: a.type, status: a.status, startedAt: a.startTime }))
  await update($, agentsAtom, () => rows).catch(() => undefined)
}

// The 4/s tick starts the first time a terminal drawing reads it, so a desktop-only session never runs it.
let tickTimer: { cancel(): void } | undefined
async function readTick($: EngineInterface) {
  tickTimer ??= $.clock.every(TICK_MS, () => {
    void update($, tickAtom, n => (n + 1) % 1_000_000)
  })
  return read($, tickAtom)
}
const sceneAtom = atom({ plugin: 'hud', key: 'scene' } as const, 'horizon')
// Whether the HUD panel is open and drawn: the horizon darkens the strip behind it, so the app's see-through
// frame round the panel reads as near-black too.
const paneOpenAtom = atom({ plugin: 'hud', key: 'paneOpen' } as const, false)

// ── Backdrops: each a shader over a still Svg, chosen with /hud-scene and kept in the store ──
const SCENES = {
  solar: 'The solar system in 3D, centred: the sun and eight planets on tilted orbits traced by fine lines and braille dots',
  horizon: 'The grid as a floor running to a glowing horizon, a halo rising behind it, pulses running down its lanes',
  margins: 'The solar system edge-on and wide, the sun near the top, the planets sweeping through both margins',
  planet: 'A giant planet across the top of the window, a tilted ring sweeping down the margins, a moon crossing',
  corner: 'A compact hologram in the lower right: a turning globe in a stack of rings on a projector pedestal',
  constellation: 'A network of data nodes over the grid, linked to their neighbours, packets of light running between them',
} as const
type SceneName = keyof typeof SCENES
const isScene = (name: string): name is SceneName => Object.hasOwn(SCENES, name)

// ── Palette ────────────────────────────────────────────────────────────────
// The HUD panel's ground on the desktop: near-black, the darkest of the horizon's sky.
const PANE_BG = '#01060a'
const C = {
  cyan: '#5ff7ff',
  teal: '#2de2e6',
  tealDim: '#1b8a90',
  tealDeep: '#0e4a52',
  grid: '#0c2c31',
  amber: '#ffa62b',
  amberDim: '#7a4a10',
  magenta: '#ff3fd2',
  violet: '#8b5cff',
  white: '#e9feff',
  red: '#ff4d5e',
  rowA: '#d5f6f8',
  rowB: '#9fd8dc',
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}
function mix(a: string, b: string, t: number): string {
  const k = Math.max(0, Math.min(1, t))
  const [r1, g1, b1] = rgb(a)
  const [r2, g2, b2] = rgb(b)
  const c = (x: number, y: number) => Math.round(x + (y - x) * k).toString(16).padStart(2, '0')
  return `#${c(r1, r2)}${c(g1, g2)}${c(b1, b2)}`
}
const num = (hex: string) => parseInt(hex.slice(1), 16)
const wave = (t: number, speed: number, offset = 0) => (Math.sin(t * speed + offset) + 1) / 2

const pad2 = (n: number) => String(Math.floor(n)).padStart(2, '0')
const clock = (ms: number) => {
  const d = new Date(ms)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}
const span = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s >= 3600 ? `${pad2(s / 3600)}:${pad2((s / 60) % 60)}:${pad2(s % 60)}` : `${pad2(s / 60)}:${pad2(s % 60)}`
}

// ── Pixel rasters: half-blocks give two pixels per cell ───────────────────
const DEFAULT = 0x01000000
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function base64(words: Uint32Array): string {
  const bytes = new Uint8Array(words.buffer)
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1] ?? 0
    const c = bytes[i + 2] ?? 0
    const n = (a << 16) | (b << 8) | c
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63]! : '='
    out += i + 2 < bytes.length ? B64[n & 63]! : '='
  }
  return out
}

// Two layers per cell: half-block pixels (two per cell, two colors) for fills,
// and braille dots (2×4 per cell, one color) for crisp lines. Text wins, then
// fills, then dots.
const BRAILLE_BIT = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
]

class Pixels {
  px: Int32Array
  dots: Uint8Array
  dotColor: Int32Array
  text = new Map<number, [number, number]>()
  readonly rows: number
  constructor(readonly w: number, readonly h: number) {
    this.rows = Math.ceil(h / 2)
    this.px = new Int32Array(w * h).fill(-1)
    this.dots = new Uint8Array(w * this.rows)
    this.dotColor = new Int32Array(w * this.rows).fill(-1)
  }
  /** A half-block pixel: x in [0, w), y in [0, h). */
  set(x: number, y: number, color: number) {
    if (x >= 0 && y >= 0 && x < this.w && y < this.h) this.px[y * this.w + x] = color
  }
  /** A braille dot: x in [0, 2w), y in [0, 4·rows). The cell takes the last color drawn. */
  dot(x: number, y: number, color: number) {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi < 0 || yi < 0 || xi >= this.w * 2 || yi >= this.rows * 4) return
    const cell = (yi >> 2) * this.w + (xi >> 1)
    this.dots[cell] = (this.dots[cell] ?? 0) | (BRAILLE_BIT[yi & 3]?.[xi & 1] ?? 0)
    this.dotColor[cell] = color
  }
  /** A braille line between two dot positions. */
  line(x0: number, y0: number, x1: number, y1: number, color: number) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))))
    for (let i = 0; i <= steps; i++) this.dot(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, color)
  }
  label(col: number, row: number, s: string, color: number) {
    ;[...s].forEach((ch, i) => this.text.set(row * this.w + col + i, [ch.codePointAt(0) ?? 32, color]))
  }
  encode(): string {
    const words = new Uint32Array(this.w * this.rows * 3)
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.w; c++) {
        const i = r * this.w + c
        const top = this.px[2 * r * this.w + c] ?? -1
        const bot = 2 * r + 1 < this.h ? (this.px[(2 * r + 1) * this.w + c] ?? -1) : -1
        const over = this.text.get(i)
        const bits = this.dots[i] ?? 0
        let cp = 0x20
        let fg = DEFAULT
        let bg = DEFAULT
        if (over !== undefined) [cp, fg] = over
        else if (top >= 0 && bot >= 0) [cp, fg, bg] = [0x2580, top, bot]
        else if (top >= 0) [cp, fg] = [0x2580, top]
        else if (bot >= 0) [cp, fg] = [0x2584, bot]
        else if (bits !== 0) [cp, fg] = [0x2800 + bits, this.dotColor[i] ?? DEFAULT]
        words[i * 3] = cp
        words[i * 3 + 1] = fg
        words[i * 3 + 2] = bg
      }
    }
    return base64(words)
  }
}

// Radial status gauge: braille tick ring lit by a rotating sweep, a filled
// value arc, a dashed braille inner ring, readout inside.
const GAUGE_COLS = 22
const GAUGE_ROWS = 11
function paintGauge(t: number, value: number, level: number, center: string, label: string): string {
  const p = new Pixels(GAUGE_COLS, GAUGE_ROWS * 2)
  // Half-block units: one per column, two per row. Dots are twice as fine.
  const cx = GAUGE_COLS / 2
  const cy = GAUGE_ROWS
  const sweep = (t * (0.15 + 0.5 * level)) % 1
  const lit = (frac: number) => {
    // How far behind the sweep, as a fading trail.
    const behind = (sweep - frac + 1) % 1
    return behind < 0.18 ? 1 - behind / 0.18 : 0
  }

  for (let y = 0; y < p.h; y++) {
    for (let x = 0; x < p.w; x++) {
      const dx = x + 0.5 - cx
      const dy = y + 0.5 - cy
      const d = Math.hypot(dx, dy)
      if (d < 7 || d >= 9.1) continue
      let frac = Math.atan2(dx, -dy) / (2 * Math.PI)
      if (frac < 0) frac += 1
      const base = frac <= value ? mix(C.amberDim, C.amber, 0.4 + 0.6 * frac) : C.tealDeep
      p.set(x, y, num(mix(base, C.white, lit(frac) * (0.25 + 0.5 * level))))
    }
  }

  // Tick ring: 60 radial ticks, every fifth longer.
  for (let k = 0; k < 60; k++) {
    const frac = k / 60
    const a = frac * 2 * Math.PI
    const r0 = k % 5 === 0 ? 9.6 : 10.1
    const r1 = 10.8
    const glow = lit(frac)
    const color = num(glow > 0 ? mix(C.teal, C.white, glow * 0.9) : k % 5 === 0 ? C.teal : C.tealDim)
    p.line(
      2 * (cx + Math.sin(a) * r0) - 0.5, 2 * (cy - Math.cos(a) * r0) - 0.5,
      2 * (cx + Math.sin(a) * r1) - 0.5, 2 * (cy - Math.cos(a) * r1) - 0.5,
      color,
    )
  }

  // Dashed inner ring that breathes.
  const ring = num(mix(C.tealDeep, C.teal, wave(t, 2)))
  for (let i = 0; i < 160; i++) {
    const frac = i / 160
    if (Math.floor(frac * 24 + t * 0.5) % 2 === 1) continue
    const a = frac * 2 * Math.PI
    p.dot(2 * (cx + Math.sin(a) * 6) - 0.5, 2 * (cy - Math.cos(a) * 6) - 0.5, ring)
  }

  p.label(Math.floor(cx - label.length / 2), 4, label, num(C.tealDim))
  p.label(Math.floor(cx - center.length / 2), 6, center, num(level > 0.5 ? C.amber : C.cyan))
  return p.encode()
}

// Oscilloscope in braille: a fine magenta→violet→cyan trace over a dotted
// baseline, louder while a turn runs.
function paintWave(t: number, cols: number, rows: number, level: number): string {
  const p = new Pixels(cols, rows * 2)
  const W = cols * 2
  const H = rows * 4
  const mid = (H - 1) / 2
  const grid = num(C.grid)
  for (let x = 0; x < W; x += 4) p.dot(x, mid, grid)
  let prev: [number, number] | null = null
  for (let x = 0; x < W; x++) {
    const u = W > 1 ? x / (W - 1) : 0
    const env = 0.35 + 0.65 * Math.sin(Math.PI * u)
    const xs = x / 2
    const v = 0.55 * Math.sin(xs * 0.42 + t * 7) + 0.3 * Math.sin(xs * 0.17 - t * 3.3) + 0.15 * Math.sin(xs * 1.3 + t * 11)
    const y = mid + v * env * (0.15 + 0.85 * level) * (H / 2 - 0.5)
    const color = num(u < 0.5 ? mix(C.magenta, C.violet, u * 2) : mix(C.violet, C.cyan, (u - 0.5) * 2))
    if (prev === null) p.dot(x, y, color)
    else p.line(prev[0], prev[1], x, y, color)
    prev = [x, y]
  }
  return p.encode()
}

// One-row equalizer for the status strip.
const BARS = [0x2581, 0x2582, 0x2583, 0x2584, 0x2585, 0x2586, 0x2587, 0x2588]
function paintBars(t: number, cols: number, level: number): string {
  const words = new Uint32Array(cols * 3)
  for (let x = 0; x < cols; x++) {
    const v = wave(t, 5 + (x % 3), x * 1.7) * 0.6 + wave(t, 2.3, x * 0.5) * 0.4
    const h = Math.max(0, Math.min(7, Math.round(v * level * 7)))
    words[x * 3] = BARS[h] ?? 0x2581
    words[x * 3 + 1] = num(h > 5 ? C.amber : mix(C.tealDeep, C.teal, h / 5))
    words[x * 3 + 2] = DEFAULT
  }
  return base64(words)
}

// ── Markdown table parsing ─────────────────────────────────────────────────
type Segment =
  | { kind: 'md'; text: string }
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'table'; header: string[]; rows: string[][] }
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/
const SEPARATOR = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/
const FENCE = /^\s*(```|~~~)/

function splitRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  return s.split(/(?<!\\)\|/).map(cell => cell.trim().replace(/\\\|/g, '|'))
}

function segment(text: string): Segment[] {
  const lines = text.split('\n')
  const out: Segment[] = []
  let md: string[] = []
  let inFence = false
  const flush = () => {
    if (md.join('').trim() !== '') out.push({ kind: 'md', text: md.join('\n') })
    md = []
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (FENCE.test(line)) inFence = !inFence
    const heading = inFence ? null : HEADING.exec(line)
    if (heading !== null) {
      flush()
      out.push({ kind: 'heading', level: heading[1]?.length ?? 1, text: (heading[2] ?? '').replace(/\*\*|`/g, '') })
      continue
    }
    const next = lines[i + 1]
    if (inFence || !line.includes('|') || next === undefined || !SEPARATOR.test(next)) {
      md.push(line)
      continue
    }
    flush()
    const header = splitRow(line)
    const rows: string[][] = []
    i += 2
    while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim() !== '') {
      rows.push(splitRow(lines[i] ?? ''))
      i++
    }
    i--
    out.push({ kind: 'table', header, rows })
  }
  flush()
  return out
}

type Run = { text: string; bold?: boolean; code?: boolean }
const runs = (cell: string): Run[] =>
  cell
    .split(/(\*\*[^*]+\*\*|`[^`]+`)/)
    .filter(part => part !== '')
    .map(part =>
      part.startsWith('**') && part.endsWith('**') && part.length > 4
        ? { text: part.slice(2, -2), bold: true }
        : part.startsWith('`') && part.endsWith('`') && part.length > 2
          ? { text: part.slice(1, -1), code: true }
          : { text: part },
    )
const width = (cell: string) => [...runs(cell).map(r => r.text).join('')].length

// What a tool call acted on, for the telemetry table.
function targetOf(e: object): string {
  const rec = e as Record<string, unknown>
  for (const key of ['command', 'file_path', 'pattern', 'path', 'url', 'query', 'description', 'skill', 'prompt']) {
    const v = rec[key]
    if (typeof v === 'string' && v.trim() !== '') {
      const s = v.replace(/\s+/g, ' ').trim()
      return key === 'file_path' || key === 'path' ? (s.split('/').pop() ?? s) : s
    }
  }
  return '—'
}

const cut = (s: string, n: number) => ([...s].length <= n ? s.padEnd(n) : [...s].slice(0, Math.max(0, n - 1)).join('') + '…')

// Desktop gauge: the same readout as the terminal's, drawn in vector.
function gaugeSvg(value: number, count: string, isWorking: boolean): string {
  const ticks = Array.from({ length: 60 }, (_, k) => {
    const a = (k / 60) * 2 * Math.PI
    const p = (r: number) => `${(60 + Math.sin(a) * r).toFixed(1)} ${(60 - Math.cos(a) * r).toFixed(1)}`
    return `M${p(k % 5 === 0 ? 47 : 50)}L${p(54)}`
  }).join('')
  const arc = (2 * Math.PI * 40 * value).toFixed(1)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="132" height="132">
<style>.sw { transform-origin: 60px 60px; animation: spin ${isWorking ? 2.5 : 7}s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }</style>
<path d="${ticks}" stroke="#1b8a90" stroke-width="1.2"/>
<circle cx="60" cy="60" r="40" fill="none" stroke="#0e4a52" stroke-width="7"/>
<circle cx="60" cy="60" r="40" fill="none" stroke="#ffa62b" stroke-width="7" stroke-dasharray="${arc} 400" transform="rotate(-90 60 60)"/>
<circle cx="60" cy="60" r="30" fill="none" stroke="#2de2e6" stroke-opacity="0.5" stroke-dasharray="4 4"/>
<g class="sw"><path d="M60 60V8" stroke="#5ff7ff" stroke-opacity="0.8" stroke-width="1.5"/></g>
<text x="60" y="55" text-anchor="middle" fill="#1b8a90" font-size="9" font-family="monospace">TOOLS</text>
<text x="60" y="74" text-anchor="middle" fill="${isWorking ? '#ffa62b' : '#5ff7ff'}" font-size="20" font-family="monospace" font-weight="bold">${count}</text>
</svg>`
}

// ── Desktop panel helpers ─────────────────────────────────────────────────
// `claude-opus-5-5[1m]` → `OPUS 5.5`; anything else as it is, upper-cased, without a bracketed suffix.
const modelName = (id: string | null) => {
  if (id === null) return 'MODEL --'
  const m = /claude-([a-z]+)-(\d+)-(\d+)/.exec(id)
  const bare = id.includes('[') ? id.slice(0, id.indexOf('[')) : id
  return (m === null ? bare : `${m[1]} ${m[2]}.${m[3]}`).toUpperCase()
}
// Context and limits: cyan with room, amber past 70%, red past 90%.
const levelColor = (pct: number) => (pct >= 90 ? C.red : pct >= 70 ? C.amber : C.cyan)
const segBar = (pct: number, width: number) => {
  const n = Math.round((Math.max(0, Math.min(100, pct)) / 100) * width)
  return '▰'.repeat(n) + '▱'.repeat(width - n)
}
// A tool's time on a log scale: 10 ms is one block, a minute is eight.
const timeBar = (ms: number | null) => {
  if (ms === null) return '▹'
  const n = Math.max(1, Math.min(8, Math.round((Math.log10(Math.max(ms, 10)) - 1) * 2)))
  return '▮'.repeat(n)
}
const LIMIT_NAMES: Record<string, string> = { five_hour: '5H LIMIT', seven_day: '7D LIMIT', spend_limit: 'SPEND' }
const until = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60000))
  if (m >= 1440) return `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}
const clockTime = (at: number) => {
  const d = new Date(at)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}
const kTokens = (n: number) => (n >= 1_000_000 ? `${n / 1_000_000}M` : `${Math.round(n / 1000)}K`)

// The context ring: how full the window is, with the tick ring and a slow sweep (faster while Claude works).
function contextGaugeSvg(pct: number | null, window: number | null, isWorking: boolean): string {
  const ticks = Array.from({ length: 60 }, (_, k) => {
    const a = (k / 60) * 2 * Math.PI
    const p = (r: number) => `${(60 + Math.sin(a) * r).toFixed(1)} ${(60 - Math.cos(a) * r).toFixed(1)}`
    return `M${p(k % 5 === 0 ? 47 : 50)}L${p(54)}`
  }).join('')
  const value = pct === null ? 0 : Math.max(0, Math.min(100, pct)) / 100
  const arc = (2 * Math.PI * 40 * value).toFixed(1)
  const color = pct === null ? C.tealDim : levelColor(pct)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="128" height="128">
<style>.sw { transform-origin: 60px 60px; animation: spin ${isWorking ? 2.5 : 9}s linear infinite; } @keyframes spin { to { transform: rotate(360deg); } }</style>
<path d="${ticks}" stroke="${C.tealDim}" stroke-width="0.8"/>
<circle cx="60" cy="60" r="40" fill="none" stroke="${C.tealDeep}" stroke-width="5"/>
<circle cx="60" cy="60" r="40" fill="none" stroke="${color}" stroke-width="5" stroke-dasharray="${arc} 400" transform="rotate(-90 60 60)"/>
<circle cx="60" cy="60" r="32" fill="none" stroke="${C.teal}" stroke-opacity="0.4" stroke-width="0.6" stroke-dasharray="2 3"/>
<g class="sw"><path d="M60 60V9" stroke="${C.cyan}" stroke-opacity="0.6" stroke-width="0.8"/></g>
<text x="60" y="50" text-anchor="middle" fill="${C.tealDim}" font-size="8" font-family="monospace" letter-spacing="1">CONTEXT</text>
<text x="60" y="70" text-anchor="middle" fill="${color}" font-size="19" font-family="monospace" font-weight="bold">${pct === null ? '--' : `${Math.round(pct)}%`}</text>
<text x="60" y="83" text-anchor="middle" fill="${C.tealDim}" font-size="7.5" font-family="monospace">${window === null ? '' : `OF ${kTokens(window)}`}</text>
</svg>`
}

// Opens the HUD panel and notes whether a surface draws it, for the horizon to darken behind it.
async function openPane($: EngineInterface) {
  const opened = (await $.ui.open({ id: PANE, title: 'SYS.HUD', backgroundColor: PANE_BG })) as { isPlaced?: boolean }
  await update($, paneOpenAtom, () => opened.isPlaced === true)
}

export const register: Register = on => {
  // Near-black, the darkest of the horizon's sky: the panel's gauges light up against it as the stars do.

  // Rasters drawn this load, repainted by the frame loop until one is unmounted.
  const live = new Map<string, { requestId: string; key: string; paint: (t: number) => string }>()
  let level = 0.2
  let isWorkingNow = false
  const startedAt = Date.now()
  let lastFrameAt = startedAt
  let inFlight = false
  // While a turn runs, the desktop pane's turn clock redraws once a second.
  let turnClock: { cancel(): void } | undefined

  on('session.start', async ($, e, next) => {
    await update($, sessionAtom, v => (v === 0 ? Date.now() : v))
    await $.command.register({ name: 'hud', description: 'Open the SYS.HUD telemetry panel' })
    await $.command.register({
      name: 'hud-scene',
      description: `Choose the desktop backdrop: ${Object.keys(SCENES).join(', ')}`,
    })
    const saved = await $.store.get('scene').catch(() => undefined)
    if (typeof saved === 'string' && isScene(saved)) await update($, sceneAtom, () => saved)
    void refreshVitals($)
    void refreshAgents($)

    // Desktop and mobile look: try the full look, then lesser ones a build refuses less of.
    const unpainted = COLOR_PROBLEMS.find(line => line.startsWith("Desktop won't paint"))
    if (unpainted !== undefined) $.ui.log(`hud: ${unpainted}`)
    for (const look of LOOKS) {
      try {
        await $.theme.set(look)
        break
      } catch (error) {
        $.ui.log(`hud: theme part refused: ${String(error)}`)
      }
    }
    void openPane($)

    $.clock.every(FRAME_MS, () => {
      // Motion follows the wall clock, so a dropped frame skips ahead
      // instead of slowing the animation down.
      const nowMs = Date.now()
      const dt = Math.min(0.25, (nowMs - lastFrameAt) / 1000)
      lastFrameAt = nowMs
      level += ((isWorkingNow ? 1 : 0.18) - level) * (1 - Math.exp(-dt * 2.5))
      if (inFlight || live.size === 0) return
      inFlight = true
      const t = (nowMs - startedAt) / 1000
      void Promise.all(
        [...live.entries()].map(([id, r]) =>
          $.ui.blit({ requestId: r.requestId, key: r.key, cells: r.paint(t) }).then(res => {
            if ('deny' in res && res.deny !== undefined) live.delete(id)
          }),
        ),
      ).finally(() => {
        inFlight = false
      })
    })
    return next(e)
  })

  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    if (e.id === PANE) await update($, paneOpenAtom, () => false)
    return result
  })

  on('command.run', { command: 'hud' }, async $ => {
    await openPane($)
    return { text: 'SYS.HUD online.' }
  })

  on('command.run', { command: 'hud-scene' }, async ($, e) => {
    const wanted = e.args.trim().toLowerCase()
    const current = await read($, sceneAtom)
    const menu = Object.entries(SCENES)
      .map(([name, about]) => `${name === current ? '▸' : ' '} ${name.padEnd(13)} ${about}`)
      .join('\n')
    if (wanted === '') return { text: `Backdrop: ${current}\n\n${menu}\n\n/hud-scene <name> to switch.` }
    if (!isScene(wanted)) return { text: `No backdrop called "${wanted}".\n\n${menu}` }
    await update($, sceneAtom, () => wanted)
    // Kept for later sessions; a store that cannot be written leaves the choice for this session alone.
    await $.store.set('scene', wanted).catch((error: unknown) => $.ui.log(`hud: scene not saved: ${String(error)}`))
    return { text: `Backdrop: ${wanted}. ${SCENES[wanted]}.` }
  })

  // ── Telemetry ────────────────────────────────────────────────────────────
  on('prompt.submit', async ($, e, next) => {
    isWorkingNow = true
    await update($, workingAtom, () => true)
    turnClock?.cancel()
    turnClock = $.clock.every(1000, () => {
      void update($, secondAtom, n => (n + 1) % 1_000_000)
      void refreshAgents($)
    })
    await update($, turnAtom, () => ({ startedAt: Date.now(), endedAt: null }))
    return next(e)
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('turn.complete', async ($, e, next) => {
    isWorkingNow = false
    await update($, workingAtom, () => false)
    turnClock?.cancel()
    turnClock = undefined
    await refreshVitals($)
    await refreshAgents($)
    await update($, turnAtom, turn => ({ ...turn, endedAt: Date.now() }))
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const started = Date.now()
    const entry: ToolEntry = { id: e.tool_use_id, tool: e.tool, target: targetOf(e), ms: null, state: 'RUN', at: started }
    await update($, toolsAtom, list => [...list, entry].slice(-50)).catch(() => undefined)
    const ran = await next(e)
    const failed = ran.deny !== undefined || ran.isError === true
    await update($, toolsAtom, list =>
      list.map(one => (one.id === entry.id ? { ...one, ms: Date.now() - started, state: failed ? 'ERR' : 'OK' } : one)),
    ).catch(() => undefined)
    return ran
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  // The engine measures context, limits, cost and the cache after each response: the panel follows.
  on('session.measure', async ($, e, next) => {
    const measured = await next(e)
    await refreshVitals($)
    return measured
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('agent.spawn', async ($, e, next) => {
    const spawned = await next(e)
    await refreshAgents($)
    return spawned
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('agent.report', async ($, e, next) => {
    const reported = await next(e)
    await refreshAgents($)
    return reported
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  // ── The HUD panel ────────────────────────────────────────────────────────
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    if (e.surface !== 'terminal') {
      // Read only to redraw: the turn clock below is worked out from the wall clock.
      await read($, secondAtom)
      const tools = await read($, toolsAtom)
      const isWorking = await read($, workingAtom)
      const turn = await read($, turnAtom)
      const done = tools.filter(x => x.state !== 'RUN')
      const errors = done.filter(x => x.state === 'ERR').length
      const okRatio = done.length === 0 ? 0 : (done.length - errors) / done.length
      const turnMs = turn.startedAt === null ? 0 : (turn.endedAt ?? Date.now()) - turn.startedAt
      const count = String(tools.length).padStart(2, '0')
      const readouts = [
        ['STATUS', isWorking ? '● ACTIVE' : '◆ STANDBY', isWorking ? C.amber : C.cyan],
        ['INTEGRITY', done.length === 0 ? '--.-%' : `${(okRatio * 100).toFixed(1)}%`, errors > 0 ? C.amber : C.cyan],
        ['FAULTS', String(errors).padStart(2, '0'), errors > 0 ? C.red : C.tealDim],
        ['TURN', `T+${span(turnMs)}`, C.white],
      ] as const
      const table = tools.slice(-12).map((x, i, all) => {
        const isNewest = i === all.length - 1
        return { x, isNewest, color: x.state === 'ERR' ? C.red : x.state === 'RUN' ? C.amber : C.teal }
      })
      if (e.surface === 'desktop') {
        const { Box, Text, Svg } = $.ui.resolve(e)
        const vitals = await read($, vitalsAtom)
        const agents = await read($, agentsAtom)
        const now = Date.now()
        const turnStart = turn.startedAt
        const thisTurn = turnStart === null ? [] : tools.filter(x => (x.at ?? 0) >= turnStart)
        const turnFaults = thisTurn.filter(x => x.state === 'ERR').length
        const recent = thisTurn.slice(-8)
        const pct = vitals.contextPercent
        const cache =
          vitals.cacheExpiresAt !== null && vitals.cacheExpiresAt > now
            ? { text: `WARM TO ${clockTime(vitals.cacheExpiresAt)}`, color: C.teal }
            : { text: 'COLD', color: C.tealDim }
        const head = `◢ ${modelName(vitals.model)}${vitals.branch === null ? '' : ` // ${vitals.branch}`}`
        // The body paints the near-black itself too and fills the pane: a surface may keep its own look under
        // the pane's backgroundColor, which is a request, not a grant. The desktop scrolls the whole tree, so a
        // percentage height has nothing to measure against: the body's rows, as the surface reports them, do.
        return (
          <Box
            flexDirection="column"
            gap={1}
            backgroundColor={PANE_BG}
            width="100%"
            minHeight={e.props.scroll?.bodyRows ?? "100%"}
          >
            <Box flexDirection="row" justifyContent="space-between">
              <Text color={C.cyan} bold>{head}</Text>
              <Text color={isWorking ? C.amber : C.tealDim} bold>{`${isWorking ? '● ACTIVE' : '◆ STANDBY'}  T+${span(turnMs)}`}</Text>
            </Box>
            <Box flexDirection="row" gap={2}>
              <Svg
                source={contextGaugeSvg(pct, vitals.contextWindow, isWorking)}
                alt={pct === null ? 'Context not measured yet' : `Context ${Math.round(pct)}% used`}
                isInteractive
              />
              <Box flexDirection="column" gap={1}>
                {vitals.limits.length === 0 && (
                  <Box flexDirection="column">
                    <Text color={C.tealDim}>USAGE LIMITS</Text>
                    <Text color={C.tealDim}>awaiting first response…</Text>
                  </Box>
                )}
                {vitals.limits.map(l => (
                  <Box flexDirection="column">
                    <Text color={C.tealDim}>
                      {`${LIMIT_NAMES[l.kind] ?? l.kind.toUpperCase()}${l.resetsAt === null ? '' : `  ↺ ${until(l.resetsAt - now)}`}`}
                    </Text>
                    <Text color={levelColor(l.percentUsed)}>{`${segBar(l.percentUsed, 12)} ${l.percentUsed.toFixed(0).padStart(3)}%`}</Text>
                  </Box>
                ))}
                <Box flexDirection="row" gap={2}>
                  <Box flexDirection="column">
                    <Text color={C.tealDim}>COST</Text>
                    <Text color={C.white} bold>{vitals.costUsd === null ? '$-.--' : `$${vitals.costUsd.toFixed(2)}`}</Text>
                  </Box>
                  <Box flexDirection="column">
                    <Text color={C.tealDim}>CACHE</Text>
                    <Text color={cache.color} bold>{cache.text}</Text>
                  </Box>
                </Box>
              </Box>
            </Box>
            <Box flexDirection="row" gap={2}>
              <Text color={C.teal} bold>▌THIS TURN</Text>
              <Text color={C.rowB}>{`${String(thisTurn.length).padStart(2, '0')} TOOLS`}</Text>
              {turnFaults > 0 && <Text color={C.red}>{`${String(turnFaults).padStart(2, '0')} FAULT${turnFaults === 1 ? '' : 'S'}`}</Text>}
            </Box>
            {recent.length === 0 && <Text color={C.tealDim}>no tools yet this turn</Text>}
            {recent.map((x, i) => {
              const isNewest = i === recent.length - 1
              const color = x.state === 'ERR' ? C.red : x.state === 'RUN' ? C.amber : C.teal
              const took = x.ms === null ? '…' : x.ms >= 1000 ? `${(x.ms / 1000).toFixed(1)}s` : `${x.ms}ms`
              return (
                <Box flexDirection="row" gap={1}>
                  <Text color={isNewest ? C.amber : C.rowA} bold={isNewest}>{cut(x.tool, 6)}</Text>
                  <Text color={C.rowB}>{cut(x.target, 22)}</Text>
                  <Text color={color}>{timeBar(x.ms).padEnd(8)}</Text>
                  <Text color={x.state === 'ERR' ? C.red : C.tealDim}>{x.state === 'ERR' ? `${took} ERR` : took}</Text>
                </Box>
              )
            })}
            {agents.length > 0 && (
              <Box flexDirection="row" gap={2}>
                <Text color={C.teal} bold>▌AGENTS</Text>
                <Text color={C.rowB}>{`${String(agents.length).padStart(2, '0')} LIVE`}</Text>
              </Box>
            )}
            {agents.map(a => (
              <Box flexDirection="row" gap={1}>
                <Text color={a.status === 'running' ? C.amber : C.tealDim}>{a.status === 'running' ? '●' : '◌'}</Text>
                <Text color={C.rowA}>{cut(a.description, 24)}</Text>
                <Text color={C.tealDim}>{cut(a.type, 10)}</Text>
                <Text color={C.white}>{span(now - a.startedAt)}</Text>
              </Box>
            ))}
          </Box>
        )
      }
      const { Box, Text } = $.ui.resolve(e)
      return (
        <Box flexDirection="column">
          <Text bold>SYS.HUD</Text>
          {readouts.map(([label, value]) => (
            <Text>
              {label}: {value}
            </Text>
          ))}
        </Box>
      )
    }
    const { Box, Text, Raster } = $.ui.resolve(e)
    const tick = await readTick($)
    const tools = await read($, toolsAtom)
    const turn = await read($, turnAtom)
    const since = await read($, sessionAtom)
    const isWorking = await read($, workingAtom)
    const now = Date.now()
    const blink = tick % 4 < 2
    const w = Math.max(30, e.props.bodyColumns)

    const done = tools.filter(x => x.state !== 'RUN')
    const errors = done.filter(x => x.state === 'ERR').length
    const okRatio = done.length === 0 ? 0 : (done.length - errors) / done.length
    const turnMs = turn.startedAt === null ? 0 : (turn.endedAt ?? now) - turn.startedAt
    const gaugeCenter = String(tools.length).padStart(2, '0')

    live.set(`${e.requestId}:gauge`, {
      requestId: e.requestId,
      key: 'gauge',
      paint: t => paintGauge(t, okRatio, level, gaugeCenter, 'TOOLS'),
    })
    const waveCols = Math.max(10, w - 2)
    live.set(`${e.requestId}:wave`, { requestId: e.requestId, key: 'wave', paint: t => paintWave(t, waveCols, 3, level) })

    const title = (label: string, right = '') => (
      <Box flexDirection="row" width={w}>
        <Text color={C.amber}>▌</Text>
        <Text color={C.teal} bold>{label} </Text>
        <Text color={C.tealDeep}>{'─'.repeat(Math.max(1, w - label.length - right.length - 3))}</Text>
        <Text color={C.tealDim}>{right}</Text>
      </Box>
    )

    const readout = (label: string, value: string, color: string) => (
      <Box flexDirection="column" marginBottom={0}>
        <Text color={C.tealDim}>{label}</Text>
        <Text color={color} bold>{value}</Text>
      </Box>
    )

    const status = isWorking ? (blink ? '● ACTIVE' : '○ ACTIVE') : '◆ STANDBY'
    const readouts = (
      <Box flexDirection="column" paddingLeft={2}>
        {readout('STATUS', status, isWorking ? C.amber : C.cyan)}
        {readout('INTEGRITY', done.length === 0 ? '--.-%' : `${(okRatio * 100).toFixed(1)}%`, errors > 0 ? C.amber : C.cyan)}
        {readout('FAULTS', String(errors).padStart(2, '0'), errors > 0 ? C.red : C.tealDim)}
        {readout('TURN', `T+${span(turnMs)}`, C.white)}
      </Box>
    )

    const gauge = <Raster key="gauge" columns={GAUGE_COLS} rows={GAUGE_ROWS} cells={paintGauge(0, okRatio, level, gaugeCenter, 'TOOLS')} />
    const isWide = w >= GAUGE_COLS + 16

    // SIGNAL PROCESSING table: the latest calls, newest highlighted.
    const tw = Math.max(8, w - 4 - 8 - 6 - 4)
    const head = `${cut('TOOL', 8)}${cut('TARGET', tw)} ${'MS'.padStart(6)} ST`
    const room = Math.max(3, Math.min(12, (e.viewport?.rows ?? 40) - 30))
    const recent = tools.slice(-room)

    return (
      <Box flexDirection="column" width={w}>
        <Box flexDirection="row" width={w}>
          <Text color={C.amber} bold>◢ </Text>
          <Text color={C.cyan} bold>CLAUDE</Text>
          <Text color={C.tealDim}>//SYS.HUD </Text>
          <Text color={C.tealDeep}>{'━'.repeat(Math.max(1, w - 30))}</Text>
          <Text color={C.cyan}> {clock(now)} </Text>
          <Text color={C.amber} bold>◣</Text>
        </Box>
        <Text color={C.tealDim}>SECTOR A9 · UPTIME {span(now - (since || now))}</Text>
        {title('CORE')}
        {isWide ? (
          <Box flexDirection="row">
            {gauge}
            {readouts}
          </Box>
        ) : (
          <Box flexDirection="column">
            {gauge}
            {readouts}
          </Box>
        )}
        {title('SIGNAL', isWorking ? 'RX ▲' : 'IDLE')}
        <Box paddingLeft={1}>
          <Raster key="wave" columns={waveCols} rows={3} cells={paintWave(0, waveCols, 3, level)} />
        </Box>
        {title('SIGNAL PROCESSING', `${tools.length} EVT`)}
        <Text color={C.tealDim} bold> {head}</Text>
        {recent.length === 0 && <Text color={C.tealDeep}> awaiting telemetry…</Text>}
        {recent.map((x, i) => {
          const isNewest = i === recent.length - 1
          const ms = x.ms === null ? (blink ? '  ····' : '   ···') : String(x.ms).padStart(6)
          const stColor = x.state === 'ERR' ? C.red : x.state === 'RUN' ? C.amber : C.teal
          const line = ` ${cut(x.tool, 8)}${cut(x.target, tw)} ${ms} `
          return isNewest ? (
            <Box flexDirection="row" backgroundColor={blink || x.state !== 'RUN' ? C.amber : C.amberDim}>
              <Text color="#1a0e00" bold>{line}</Text>
              <Text color="#1a0e00" bold>{x.state.padEnd(3)}</Text>
            </Box>
          ) : (
            <Box flexDirection="row">
              <Text color={i % 2 === 0 ? C.rowA : C.rowB}>{line}</Text>
              <Text color={stColor}>{x.state.padEnd(3)}</Text>
            </Box>
          )
        })}
      </Box>
    )
  })

  // ── Status strip above the prompt ────────────────────────────────────────
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.hasSurvey) return next(e)
    const { Box, Text, Raster } = $.ui.resolve(e)
    const tick = await readTick($)
    const tools = await read($, toolsAtom)
    const turn = await read($, turnAtom)
    const isWorking = await read($, workingAtom)
    const now = Date.now()
    const errors = tools.filter(x => x.state === 'ERR').length
    const turnMs = turn.startedAt === null ? 0 : (turn.endedAt ?? now) - turn.startedAt
    const blink = tick % 4 < 2
    const bars = 16

    live.set(`${e.requestId}:bars`, { requestId: e.requestId, key: 'bars', paint: t => paintBars(t, bars, level) })

    const sep = <Text color={C.tealDeep}> │ </Text>
    const field = (label: string, value: string, color: string) => [
      <Text color={C.tealDim}>{label} </Text>,
      <Text color={color} bold>{value}</Text>,
    ]

    return (
      <Box flexDirection="row" width={e.props.bodyColumns}>
        <Text color={C.amber} bold>◢ </Text>
        <Text color={isWorking ? C.amber : C.cyan} bold>
          {isWorking ? (blink ? 'SYS ▸ ACTIVE ' : 'SYS ▹ ACTIVE ') : 'SYS ◆ STANDBY'}
        </Text>
        <Text> </Text>
        <Raster key="bars" columns={bars} rows={1} cells={paintBars(0, bars, level)} />
        {sep}
        {field('T+', span(turnMs), C.white)}
        {sep}
        {field('TOOLS', String(tools.length).padStart(2, '0'), C.cyan)}
        {sep}
        {field('ERR', String(errors), errors > 0 ? C.red : C.tealDim)}
        {sep}
        <Text color={C.tealDim}>{clock(now)}</Text>
        <Text color={C.amber} bold> ◣</Text>
      </Box>
    )
  })

  // ── HUD tables in replies ────────────────────────────────────────────────
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    if (e.surface !== 'terminal' || e.props.isSummary) return next(e)
    const segments = segment(e.props.text)
    if (!segments.some(s => s.kind !== 'md')) return next(e)

    const { Box, Text, Markdown } = $.ui.resolve(e)
    const tick = e.props.onScreen === null ? 0 : await readTick($)
    const t = (tick * TICK_MS) / 1000
    const maxCol = Math.max(12, Math.floor(((e.viewport?.columns ?? 120) - 10) / 3))

    const drawTable = (seg: Extract<Segment, { kind: 'table' }>, index: number) => {
      const cols = seg.header.length
      const widths = seg.header.map((h, c) => Math.min(maxCol, Math.max(width(h), ...seg.rows.map(r => width(r[c] ?? '')))))
      const total = widths.reduce((a, b) => a + b, 0) + 3 * (cols - 1)
      const frame = mix(C.tealDim, C.cyan, wave(t, 2.2, index))
      // A scan highlight steps down the rows, as on a live readout.
      const scan = seg.rows.length === 0 ? -1 : Math.floor(tick / 3) % (seg.rows.length + 2)

      const cellRuns = (cell: string, color: string, bold: boolean) =>
        runs(cell).map(r => (
          <Text color={r.code ? C.amber : color} bold={bold || r.bold}>
            {r.text}
          </Text>
        ))

      const row = (cells: string[], colorFor: (c: number) => string, opts: { bold?: boolean; bg?: string; sepColor: string }) => (
        <Box flexDirection="row" backgroundColor={opts.bg}>
          {Array.from({ length: cols }, (_, c) => [
            c > 0 ? <Text color={opts.sepColor}> │ </Text> : null,
            <Box width={widths[c]}>
              <Text>{cellRuns(c === 0 || !opts.bold ? (cells[c] ?? '') : (cells[c] ?? '').toUpperCase(), colorFor(c), opts.bold === true || c === 0)}</Text>
            </Box>,
          ])}
        </Box>
      )

      return (
        <Box flexDirection="column">
          <Box flexDirection="row">
            <Text color={C.amber}>▌</Text>
            <Text color={C.teal} bold>DATA TABLE </Text>
            <Text color={C.tealDim}>// {cols}×{seg.rows.length} </Text>
            <Text color={C.tealDeep}>{'─'.repeat(Math.max(2, Math.min(total - 14, 40)))}</Text>
            <Text color={C.amber}> ◣</Text>
          </Box>
          <Box flexDirection="column" borderStyle="single" borderColor={frame} paddingX={1}>
            {row(seg.header.map(h => h.toUpperCase()), () => C.cyan, { bold: true, sepColor: C.tealDeep })}
            <Text color={C.tealDeep}>{'━'.repeat(total)}</Text>
            {seg.rows.map((r, i) =>
              i === scan
                ? row(r, () => '#1a0e00', { bg: C.amber, sepColor: '#1a0e00' })
                : row(r, c => (c === 0 ? C.amber : i % 2 === 0 ? C.rowA : C.rowB), { sepColor: C.tealDeep }),
            )}
          </Box>
        </Box>
      )
    }

    // Section bars: ▌ TITLE ──── ◣ for the top levels, ▸ Title below.
    const drawHeading = (level: number, text: string) =>
      level <= 2 ? (
        <Box flexDirection="row" marginTop={1}>
          <Text color={C.amber} bold>▌ </Text>
          <Text color={C.cyan} bold>{text.toUpperCase()} </Text>
          <Text color={C.tealDeep}>{'─'.repeat(Math.max(2, Math.min(48, (e.viewport?.columns ?? 100) - text.length - 12)))}</Text>
          <Text color={C.amber}> ◣</Text>
        </Box>
      ) : (
        <Box flexDirection="row" marginTop={1}>
          <Text color={C.amber}>▸ </Text>
          <Text color={C.teal} bold>{text}</Text>
        </Box>
      )

    let tableIndex = 0
    return (
      <Box flexDirection="column">
        {segments.map(seg =>
          seg.kind === 'md' ? (
            <Markdown text={seg.text} />
          ) : seg.kind === 'heading' ? (
            drawHeading(seg.level, seg.text)
          ) : (
            drawTable(seg, tableIndex++)
          ),
        )}
      </Box>
    )
  })

  // ── Desktop backdrop scene ───────────────────────────────────────────────
  // The chosen scene's shader over its still Svg, which mobile and Reduce Motion show alone. `busy` wakes the
  // scene while Claude works; the app eases it, so it is sent only as it flips. Each Shader names its file as a
  // literal, as the engine reads it off the source.
  on('ui.render', { component: 'Backdrop' }, async ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') return next(e)
    if (e.props.scene !== 'sys-hud') return next(e)
    const { Svg, Shader } = $.ui.resolve(e)
    const busy = { busy: (await read($, workingAtom)) ? 1 : 0 }
    const name = await read($, sceneAtom)
    const scene: SceneName = isScene(name) ? name : 'horizon'
    const still = <Svg source={scene === 'solar' ? SCENE : STILLS[scene]} alt={SCENES[scene]} isInteractive />
    switch (scene) {
      case 'horizon':
        return (
          <Shader module="./horizon.ts" values={{ ...busy, pane: (await read($, paneOpenAtom)) ? 1 : 0 }}>
            {still}
          </Shader>
        )
      case 'margins':
        return <Shader module="./margins.ts" values={busy}>{still}</Shader>
      case 'planet':
        return <Shader module="./planet.ts" values={busy}>{still}</Shader>
      case 'corner':
        return <Shader module="./corner.ts" values={busy}>{still}</Shader>
      case 'constellation':
        return <Shader module="./constellation.ts" values={busy}>{still}</Shader>
      default:
        return <Shader module="./hologram.ts" values={busy}>{still}</Shader>
    }
  })

  // ── Tool rows: a status tag and duration beside each call ────────────────
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const row = await next(e)
    const tools = await read($, toolsAtom)
    const call = tools.find(x => x.id === e.props.tool_use_id)
    if (call === undefined) return row
    const { Box, Text } = $.ui.resolve(e)
    const [tag, color] =
      call.state === 'ERR' ? ['[ERR ]', C.red] : call.state === 'RUN' ? ['[ ·· ]', C.amber] : ['[ OK ]', C.teal]
    const ms = call.ms === null ? '' : call.ms >= 1000 ? `${(call.ms / 1000).toFixed(1)}s` : `${call.ms}ms`
    return (
      <Box flexDirection="row">
        <Box flexDirection="column" width={7} flexShrink={0}>
          <Text color={color} bold>{tag}</Text>
          {ms !== '' && <Text color={C.tealDim}>{ms.padStart(6)}</Text>}
        </Box>
        <Box flexDirection="column" flexGrow={1}>
          {row}
        </Box>
      </Box>
    )
  })

  // ── Code blocks: a labeled frame ─────────────────────────────────────────
  on('ui.render', { component: 'CodeBlock' }, ($, e, next) => {
    if (e.surface !== 'terminal' || !e.props.isClosed) return next(e)
    const { Box, Text, Code } = $.ui.resolve(e)
    const source = e.props.source.replace(/\n$/, '')
    const lines = source === '' ? 0 : source.split('\n').length
    const lang = e.props.language === '' ? 'TEXT' : e.props.language.toUpperCase()
    return (
      <Box flexDirection="column">
        <Box flexDirection="row">
          <Text color={C.amber}>▌</Text>
          <Text color={C.teal} bold>CODE </Text>
          <Text color={C.tealDim}>// {lang} · {lines} LN </Text>
          <Text color={C.tealDeep}>{'─'.repeat(20)}</Text>
          <Text color={C.amber}> ◣</Text>
        </Box>
        <Box borderStyle="single" borderColor={C.tealDeep} paddingX={1}>
          <Code source={source} language={e.props.language === '' ? undefined : e.props.language} />
        </Box>
      </Box>
    )
  })

  // ── Spinner: teal shimmer with an amber scan ─────────────────────────────
  on('ui.render', { component: 'Spinner' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const tick = await readTick($)
    const word = [...(e.props.message ?? e.props.word).toUpperCase()]
    const hl = (tick % (word.length + 6)) - 3
    const letters = word.map((ch, i) => {
      const shine = Math.max(0, 1 - Math.abs(i - hl) / 2)
      return (
        <Text color={shine > 0.5 ? C.amber : mix(C.tealDim, C.cyan, shine + 0.3)} bold={shine > 0.5}>
          {ch}
        </Text>
      )
    })
    const engine = await next({ ...e, props: { ...e.props, word: '', message: null, suffix: '' } })
    return (
      <Box flexDirection="row">
        <Text color={C.amber}>◢ </Text>
        <Text>{letters}</Text>
        <Text color={C.tealDim}> ▸▸ </Text>
        {engine}
      </Box>
    )
  })

  // ── Backdrop grid, corner brackets and scan line (fullscreen only) ───────
  on('ui.render', { component: 'Underlay' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const tick = await readTick($)
    const { columns, rows } = e.props
    const scanRow = tick % (rows + 10)
    const glowCol = (tick * 2) % (columns + 20)

    const glyphAt = (r: number, c: number): [string, string] | null => {
      const last = columns - 1
      const bottom = rows - 1
      // Corner brackets.
      if ((r === 0 || r === bottom) && (c < 6 || c > last - 6)) return ['━', C.tealDim]
      if ((c === 0 || c === last) && (r < 3 || r > bottom - 3)) return ['┃', C.tealDim]
      if (r === scanRow && c % 2 === 0) return ['─', mix(C.grid, C.teal, Math.max(0.15, 1 - Math.abs(c - glowCol) / 24))]
      if (r % 6 === 0 && c % 24 === 0) return ['+', C.tealDeep]
      if (r % 3 === 0 && c % 6 === 0) return ['·', C.grid]
      return null
    }

    return (
      <Box flexDirection="column">
        {Array.from({ length: rows }, (_, r) => {
          const parts: RenderChildren[] = []
          let blank = ''
          for (let c = 0; c < columns; c++) {
            const g = glyphAt(r, c)
            if (g === null) {
              blank += ' '
              continue
            }
            if (blank !== '') parts.push(blank)
            blank = ''
            parts.push(<Text color={g[1]}>{g[0]}</Text>)
          }
          return <Text>{parts.length === 0 ? ' ' : parts}</Text>
        })}
      </Box>
    )
  })
}
