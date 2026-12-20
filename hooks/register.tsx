import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren } from 'claude-code'

import type { AgentRow, LimitRow, ToolEntry, Turn, Vitals } from '../types'

import { COLOR_PROBLEMS, LOOKS, SCENE } from './look'
import { STILLS } from './stills'

// ── Clocks ─────────────────────────────────────────────────────────────────
// `tick` drives text redraws: 4/s during a turn, 1/s idle (just the clock).
// Rasters are repainted by blit, without any redraw: 30fps during a turn, and
// 8fps at a quarter speed once idle, which moves as far per frame as 30fps does.
// Only rasters whose cells changed are sent.
const TICK_MS = 250
const FRAME_MS = 33
const IDLE_FRAME_MS = 125
const IDLE_LEVEL = 0.18
const IDLE_SPEED = 0.25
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

// The tick starts the first time a terminal drawing reads it, so a desktop-only session never runs it.
// It steps 4/s while a turn runs and once a second idle, which is all the clock needs.
let tickTimer: { cancel(): void } | undefined
let tickCount = 0
let tickBusy = false
async function readTick($: EngineInterface) {
  tickTimer ??= $.clock.every(TICK_MS, () => {
    tickCount++
    if (!tickBusy && tickCount % 4 !== 0) return
    void update($, tickAtom, n => (n + 1) % 1_000_000)
  })
  return read($, tickAtom)
}
const sceneAtom = atom({ plugin: 'hud', key: 'scene' } as const, 'horizon')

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
// Each raster paints into a canvas kept for its life: no per-frame allocation,
// colours as integers, and the encoded cells cached until a cell changes, so
// the frame loop can skip blits that would repaint the same picture.
const DEFAULT = 0x01000000
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function base64(bytes: Uint8Array): string {
  const native = (bytes as Uint8Array & { toBase64?: () => string }).toBase64
  if (typeof native === 'function') return native.call(bytes)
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

// Integer colour lerp, rounding each channel as `mix` does.
function mixI(a: number, b: number, t: number): number {
  const k = t < 0 ? 0 : t > 1 ? 1 : t
  const r = Math.round(((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * k)
  const g = Math.round(((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * k)
  const bl = Math.round((a & 255) + ((b & 255) - (a & 255)) * k)
  return (r << 16) | (g << 8) | bl
}
// Colour animation in steps: a cell's colour changes a few times as a strand
// turns instead of every frame, which is what the terminal pays for.
const COLOR_STEPS = 6
const P = {
  cyan: num(C.cyan), teal: num(C.teal), tealDim: num(C.tealDim), tealDeep: num(C.tealDeep), grid: num(C.grid),
  amber: num(C.amber), amberDim: num(C.amberDim), magenta: num(C.magenta), violet: num(C.violet), white: num(C.white),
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

class Canvas {
  readonly rows: number
  readonly px: Int32Array
  readonly dots: Uint8Array
  readonly dotColor: Int32Array
  readonly textCp: Int32Array
  readonly textFg: Int32Array
  readonly words: Uint32Array
  readonly bytes: Uint8Array
  private encoded = ''
  constructor(readonly w: number, readonly h: number) {
    this.rows = Math.ceil(h / 2)
    const n = w * this.rows
    this.px = new Int32Array(w * h)
    this.dots = new Uint8Array(n)
    this.dotColor = new Int32Array(n)
    this.textCp = new Int32Array(n).fill(-1)
    this.textFg = new Int32Array(n)
    // Filled with a value no cell packs to, so the first pack always encodes.
    this.words = new Uint32Array(n * 3).fill(0xffffffff)
    this.bytes = new Uint8Array(this.words.buffer)
  }
  clear() {
    this.px.fill(-1)
    this.dots.fill(0)
    this.dotColor.fill(-1)
  }
  /** A braille dot as (cell << 8 | bit), or -1 off the canvas: x in [0, 2w), y in [0, 4·rows). */
  dotCell(x: number, y: number): number {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi < 0 || yi < 0 || xi >= this.w * 2 || yi >= this.rows * 4) return -1
    return (((yi >> 2) * this.w + (xi >> 1)) << 8) | BRAILLE_BIT[yi & 3]![xi & 1]!
  }
  /** Lights a dotCell; the cell takes the last color drawn. */
  lightCell(c: number, color: number) {
    if (c < 0) return
    this.dots[c >> 8]! |= c & 255
    this.dotColor[c >> 8] = color
  }
  dot(x: number, y: number, color: number) {
    this.lightCell(this.dotCell(x, y), color)
  }
  /** A braille line between two dot positions. */
  line(x0: number, y0: number, x1: number, y1: number, color: number) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))))
    for (let i = 0; i <= steps; i++) this.dot(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps, color)
  }
  label(col: number, row: number, s: string, color: number) {
    let i = 0
    for (const ch of s) {
      this.textCp[row * this.w + col + i] = ch.codePointAt(0) ?? 32
      this.textFg[row * this.w + col + i] = color
      i++
    }
  }
  /** The cells as Raster `cells`: re-encoded only when a cell changed since the last call. */
  cells(): string {
    const { w, h, px, dots, dotColor, textCp, textFg, words } = this
    let changed = false
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < w; c++) {
        const i = r * w + c
        const top = px[2 * r * w + c]!
        const bot = 2 * r + 1 < h ? px[(2 * r + 1) * w + c]! : -1
        let cp = 0x20
        let fg = DEFAULT
        let bg = DEFAULT
        if (textCp[i]! >= 0) {
          cp = textCp[i]!
          fg = textFg[i]!
        } else if (top >= 0 && bot >= 0) {
          cp = 0x2580
          fg = top
          bg = bot
        } else if (top >= 0) {
          cp = 0x2580
          fg = top
        } else if (bot >= 0) {
          cp = 0x2584
          fg = bot
        } else if (dots[i] !== 0) {
          cp = 0x2800 + dots[i]!
          fg = dotColor[i]!
        }
        const j = i * 3
        if (words[j] !== cp || words[j + 1] !== fg || words[j + 2] !== bg) {
          words[j] = cp
          words[j + 1] = fg
          words[j + 2] = bg
          changed = true
        }
      }
    }
    if (changed) this.encoded = base64(this.bytes)
    return this.encoded
  }
}

// Double helix: two braille strands twisting past each other, rungs between
// them. Depth is shading: each strand brightens as it turns toward you and
// dims behind, and the back half is drawn first so the front crosses over it.
// Rungs light amber left to right in proportion to the calls that succeeded.
// One canvas, palette and geometry per size.
const HELIX_ROWS = 8
const HELIX_TURN = 34 // dots per full turn
const HELIX_SPIN = 3.2 // radians per unit of animation time
const HELIX_RUNG = 6 // dots between rungs
const SHADES = COLOR_STEPS + 1
type Helix = { p: Canvas; shade: Int32Array; rungOk: Int32Array; rungIdle: Int32Array; strandA: Float64Array; strandB: Float64Array }
const helixCanvases = new Map<number, Helix>()
function helixFor(cols: number, rows: number): Helix {
  const key = cols * 64 + rows
  const hit = helixCanvases.get(key)
  if (hit !== undefined) return hit
  const W = cols * 2
  // shade[(s * W + x) * SHADES + k]: strand s's colour at x, k steps toward you.
  const shade = new Int32Array(2 * W * SHADES)
  for (let x = 0; x < W; x++) {
    const u = W > 1 ? x / (W - 1) : 0
    const bases = [mixI(P.magenta, P.violet, u), mixI(P.teal, P.cyan, u)]
    for (let s = 0; s < 2; s++)
      for (let k = 0; k < SHADES; k++) shade[(s * W + x) * SHADES + k] = mixI(P.tealDeep, bases[s]!, 0.3 + (0.7 * k) / COLOR_STEPS)
  }
  const rungOk = Int32Array.from({ length: SHADES }, (_, k) => mixI(P.amberDim, P.amber, k / COLOR_STEPS))
  const rungIdle = Int32Array.from({ length: SHADES }, (_, k) => mixI(P.grid, P.tealDim, k / COLOR_STEPS))
  const made = { p: new Canvas(cols, rows * 2), shade, rungOk, rungIdle, strandA: new Float64Array(W), strandB: new Float64Array(W) }
  if (helixCanvases.size >= 8) helixCanvases.clear()
  helixCanvases.set(key, made)
  return made
}

function paintHelix(t: number, cols: number, rows: number, okRatio: number): string {
  const hx = helixFor(cols, rows)
  const { p, shade, rungOk, rungIdle, strandA, strandB } = hx
  const W = cols * 2
  const H = rows * 4
  const mid = (H - 1) / 2
  const amp = H / 2 - 1.5
  const k = (2 * Math.PI) / HELIX_TURN
  const spin = t * HELIX_SPIN
  p.clear()
  for (let x = 0; x < W; x++) {
    const a = x * k + spin
    strandA[x] = a
    strandB[x] = a + Math.PI
  }
  // Rungs, behind both strands: dashed, brighter when facing you.
  const rungs = Math.floor((W - 1) / HELIX_RUNG) + 1
  for (let i = 0; i < rungs; i++) {
    const x = i * HELIX_RUNG
    const a = strandA[x]!
    const y0 = mid + Math.sin(a) * amp
    const y1 = mid - Math.sin(a) * amp
    const face = Math.round(Math.abs(Math.cos(a)) * COLOR_STEPS)
    const color = (i + 0.5) / rungs <= okRatio ? rungOk[face]! : rungIdle[face]!
    for (let y = Math.min(y0, y1) + 2; y <= Math.max(y0, y1) - 2; y += 2) p.dot(x, y, color)
  }
  // Strands: the half turned away first, then the half toward you over it.
  for (const front of [false, true]) {
    for (let s = 0; s < 2; s++) {
      const angles = s === 0 ? strandA : strandB
      for (let x = 1; x < W; x++) {
        const a = angles[x]!
        const depth = Math.cos(a)
        if (depth >= 0 !== front) continue
        const color = shade[(s * W + x) * SHADES + Math.round(((depth + 1) / 2) * COLOR_STEPS)]!
        p.line(x - 1, mid + Math.sin(angles[x - 1]!) * amp, x, mid + Math.sin(a) * amp, color)
      }
    }
  }
  return p.cells()
}

// Heartbeat trace in box-drawing lines: a flat line on the middle row that
// scrolls left on the wall clock, one full blip per tool call (amber while it
// runs, teal once done, red if it failed) and a small dim beat every
// TRACE_BEAT_MS while a turn runs between calls. Blips fade as they age. It
// moves a whole cell at a time, so only the cells under a blip change; once
// idle with nothing on screen, nothing changes at all.
const TRACE_ROWS = 3
const TRACE_SPEED = 6 // columns per second
const TRACE_BEAT_MS = 1500
const TRACE_GAP_MS = (5 / TRACE_SPEED) * 1000 // a blip's width in time: closer ones queue up behind it
type Blip = { at: number; id: string; state: 'RUN' | 'OK' | 'ERR' }
const blips: Blip[] = []
const workSpans: { start: number; end: number | null }[] = []
function traceCall(id: string, now: number) {
  const last = blips[blips.length - 1]
  blips.push({ at: last === undefined ? now : Math.max(now, last.at + TRACE_GAP_MS), id, state: 'RUN' })
  if (blips.length > 200) blips.splice(0, blips.length - 200)
}
function traceDone(id: string, state: 'OK' | 'ERR') {
  const blip = blips.find(b => b.id === id)
  if (blip !== undefined) blip.state = state
}
function traceWork(isWorking: boolean, now: number) {
  const open = workSpans[workSpans.length - 1]
  if (isWorking && (open === undefined || open.end !== null)) workSpans.push({ start: now, end: null })
  if (!isWorking && open !== undefined && open.end === null) open.end = now
  if (workSpans.length > 50) workSpans.splice(0, workSpans.length - 50)
}

// Full blip, columns 1..4 of it, as [top, middle, bottom]; '' keeps the line.
const BLIP = [
  ['╭', '╯', ''],
  ['╮', '╰', ''],
  ['', '╮', '╰'],
  ['', '╭', '╯'],
]
// Small beat: up a row and back.
const BEAT = [
  ['╭', '╯', ''],
  ['╮', '╰', ''],
]
const traceGrids = new Map<number, { words: Uint32Array; encoded: string; cp: Int32Array; fg: Int32Array }>()
const TRACE_HEAD = { RUN: P.amber, OK: P.cyan, ERR: num(C.red) } as const
function paintTrace(cols: number): string {
  let g = traceGrids.get(cols)
  if (g === undefined) {
    const n = cols * TRACE_ROWS
    g = { words: new Uint32Array(n * 3).fill(0xffffffff), encoded: '', cp: new Int32Array(n), fg: new Int32Array(n) }
    if (traceGrids.size >= 8) traceGrids.clear()
    traceGrids.set(cols, g)
  }
  const { words, cp, fg } = g
  const now = Date.now()
  const span = (cols / TRACE_SPEED) * 1000
  // The column a moment is drawn at: the right edge is now; whole cells only.
  const colOf = (at: number) => cols - 1 - Math.floor(((now - at) / 1000) * TRACE_SPEED)
  const fade = (at: number, color: number) =>
    mixI(P.tealDeep, color, 0.35 + (0.65 * Math.round((1 - Math.min(1, (now - at) / span)) * COLOR_STEPS)) / COLOR_STEPS)
  cp.fill(0x20)
  for (let c = 0; c < cols; c++) {
    cp[cols + c] = 0x2500
    fg[cols + c] = P.tealDim
  }
  const stamp = (start: number, shape: string[][], color: number) => {
    for (let i = 0; i < shape.length; i++) {
      const c = start + 1 + i
      if (c < 0 || c >= cols) continue
      for (let r = 0; r < TRACE_ROWS; r++) {
        const ch = shape[i]![r]!
        if (ch === '') continue
        cp[r * cols + c] = ch.codePointAt(0)!
        fg[r * cols + c] = color
      }
    }
  }
  // Beats first, where no call's blip is near, so a call draws over them.
  for (const s of workSpans) {
    const end = s.end ?? now
    if (end < now - span) continue
    for (let at = Math.ceil(Math.max(s.start, now - span) / TRACE_BEAT_MS) * TRACE_BEAT_MS; at <= end; at += TRACE_BEAT_MS) {
      if (blips.some(b => Math.abs(b.at - at) < TRACE_GAP_MS)) continue
      stamp(colOf(at), BEAT, fade(at, P.tealDim))
    }
  }
  for (const b of blips) {
    if (b.at > now || b.at < now - span - 1000) continue
    stamp(colOf(b.at), BLIP, fade(b.at, TRACE_HEAD[b.state]))
  }
  let changed = false
  for (let i = 0; i < cols * TRACE_ROWS; i++) {
    const j = i * 3
    const color = cp[i] === 0x20 ? DEFAULT : fg[i]!
    if (words[j] !== cp[i] || words[j + 1] !== color) {
      words[j] = cp[i]!
      words[j + 1] = color
      words[j + 2] = DEFAULT
      changed = true
    }
  }
  if (changed) g.encoded = base64(new Uint8Array(words.buffer))
  return g.encoded
}

// One-row equalizer for the status strip.
const BARS = [0x2581, 0x2582, 0x2583, 0x2584, 0x2585, 0x2586, 0x2587, 0x2588]
const BAR_COLOR = Int32Array.from({ length: 8 }, (_, h) => (h > 5 ? P.amber : mixI(P.tealDeep, P.teal, h / 5)))
const barCanvases = new Map<number, { words: Uint32Array; encoded: string }>()
function paintBars(t: number, cols: number, level: number): string {
  let entry = barCanvases.get(cols)
  if (entry === undefined) {
    entry = { words: new Uint32Array(cols * 3).fill(0xffffffff), encoded: '' }
    if (barCanvases.size >= 8) barCanvases.clear()
    barCanvases.set(cols, entry)
  }
  const { words } = entry
  let changed = false
  for (let x = 0; x < cols; x++) {
    const v = wave(t, 5 + (x % 3), x * 1.7) * 0.6 + wave(t, 2.3, x * 0.5) * 0.4
    const h = Math.max(0, Math.min(7, Math.round(v * level * 7)))
    if (words[x * 3] !== BARS[h]) {
      words[x * 3] = BARS[h]!
      words[x * 3 + 1] = BAR_COLOR[h]!
      words[x * 3 + 2] = DEFAULT
      changed = true
    }
  }
  if (changed) entry.encoded = base64(new Uint8Array(words.buffer))
  return entry.encoded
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

// Parsed replies, so redraws of the same text don't re-parse it.
const segmentCache = new Map<string, Segment[]>()
function segment(text: string): Segment[] {
  const hit = segmentCache.get(text)
  if (hit !== undefined) return hit
  const parsed = parseSegments(text)
  if (segmentCache.size >= 200) segmentCache.delete(segmentCache.keys().next().value as string)
  segmentCache.set(text, parsed)
  return parsed
}
function parseSegments(text: string): Segment[] {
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

// ── Frame loop ─────────────────────────────────────────────────────────────
// Module state, as the frame loop's functions take `$`; a reload starts it over.
// Rasters drawn this load, repainted by the frame loop until one is unmounted.
// `last` is what the raster shows; `pending` holds its next blit until this one lands.
type LiveRaster = { requestId: string; key: string; paint: (t: number) => string; last: string; pending: boolean }
const live = new Map<string, LiveRaster>()
const track = (id: string, requestId: string, key: string, paint: (t: number) => string): string => {
  const cells = paint(phase)
  const had = live.get(id)
  live.set(id, { requestId, key, paint, last: cells, pending: had?.pending ?? false })
  return cells
}

let level = 0.2
let isWorkingNow = false
let lastFrameAt = Date.now()
// Animation time: advances with the wall clock, at a quarter speed idle, eased with the level. A redraw paints
// at it too, so a redraw shows the frame already on screen instead of jumping.
let phase = 0
let frames: { cancel(): void } | undefined
let frameMs = 0
// Finished tool calls, so their rows stop reading (and redrawing on) the tools atom; and those still running.
const finished = new Map<string, Pick<ToolEntry, 'ms' | 'state'>>()
const running = new Set<string>()

function frame($: EngineInterface) {
  // Motion follows the wall clock, so a dropped frame skips ahead
  // instead of slowing the animation down.
  const nowMs = Date.now()
  const dt = Math.min(0.25, (nowMs - lastFrameAt) / 1000)
  lastFrameAt = nowMs
  level += ((isWorkingNow ? 1 : IDLE_LEVEL) - level) * (1 - Math.exp(-dt * 2.5))
  const busy = Math.max(0, Math.min(1, (level - IDLE_LEVEL) / (1 - IDLE_LEVEL)))
  phase += dt * (IDLE_SPEED + (1 - IDLE_SPEED) * busy)
  if (!isWorkingNow && busy < 0.01 && frameMs !== IDLE_FRAME_MS) runFrames($, IDLE_FRAME_MS)
  for (const [id, r] of live) {
    if (r.pending) continue
    const cells = r.paint(phase)
    if (cells === r.last) continue
    r.pending = true
    void $.ui
      .blit({ requestId: r.requestId, key: r.key, cells })
      .then(res => {
        if ('deny' in res && res.deny !== undefined) live.delete(id)
        else r.last = cells
      })
      .catch(() => live.delete(id))
      .finally(() => {
        r.pending = false
      })
  }
}
function runFrames($: EngineInterface, ms: number) {
  if (frames !== undefined && frameMs === ms) return
  frames?.cancel()
  frameMs = ms
  frames = $.clock.every(ms, () => frame($))
}

export const register: Register = on => {
  // Near-black, the darkest of the horizon's sky: the panel's gauges light up against it as the stars do.
  const paneLook = { id: PANE, title: 'SYS.HUD', backgroundColor: 'transparent' }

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
    void $.ui.open(paneLook)

    // Rows the transcript drew before this load keep their tags without watching the tools atom.
    for (const x of await read($, toolsAtom).catch(() => [] as ToolEntry[]))
      if (x.state !== 'RUN') finished.set(x.id, { ms: x.ms, state: x.state })
    lastFrameAt = Date.now()
    runFrames($, FRAME_MS)
    return next(e)
  })

  on('command.run', { command: 'hud' }, async $ => {
    await $.ui.open(paneLook)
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
    tickBusy = true
    traceWork(true, Date.now())
    runFrames($, FRAME_MS)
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
    tickBusy = false
    traceWork(false, Date.now())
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
    running.add(entry.id)
    traceCall(entry.id, started)
    await update($, toolsAtom, list => [...list, entry].slice(-50)).catch(() => undefined)
    const ran = await next(e)
    const failed = ran.deny !== undefined || ran.isError === true
    finished.set(entry.id, { ms: Date.now() - started, state: failed ? 'ERR' : 'OK' })
    running.delete(entry.id)
    traceDone(entry.id, failed ? 'ERR' : 'OK')
    if (finished.size > 2000) finished.delete(finished.keys().next().value as string)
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
        // No background of its own: the app paints the pane and pads it, and no plugin reaches that padding, so
        // a fill here would sit as a dark block inside a grey frame.
        return (
          <Box flexDirection="column" gap={1}>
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
    // Beside the readouts when there is room for a helix of some length, above them otherwise.
    const isWide = w >= 44
    const helixCols = isWide ? w - 13 : w
    const helixCells = track(`${e.requestId}:helix`, e.requestId, 'helix', t => paintHelix(t, helixCols, HELIX_ROWS, okRatio))
    const traceCols = Math.max(10, w - 2)
    const traceCells = track(`${e.requestId}:trace`, e.requestId, 'trace', () => paintTrace(traceCols))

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

    const helix = <Raster key="helix" columns={helixCols} rows={HELIX_ROWS} cells={helixCells} />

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
            {helix}
            {readouts}
          </Box>
        ) : (
          <Box flexDirection="column">
            {helix}
            {readouts}
          </Box>
        )}
        {title('SIGNAL', isWorking ? 'RX ▲' : 'IDLE')}
        <Box paddingLeft={1}>
          <Raster key="trace" columns={traceCols} rows={TRACE_ROWS} cells={traceCells} />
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

    const barCells = track(`${e.requestId}:bars`, e.requestId, 'bars', t => paintBars(t, bars, level))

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
        <Raster key="bars" columns={bars} rows={1} cells={barCells} />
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
    // Static: reading the tick here would redraw every reply on screen 4x a second.
    const maxCol = Math.max(12, Math.floor(((e.viewport?.columns ?? 120) - 10) / 3))

    const drawTable = (seg: Extract<Segment, { kind: 'table' }>, index: number) => {
      const cols = seg.header.length
      const widths = seg.header.map((h, c) => Math.min(maxCol, Math.max(width(h), ...seg.rows.map(r => width(r[c] ?? '')))))
      const total = widths.reduce((a, b) => a + b, 0) + 3 * (cols - 1)
      const frame = index % 2 === 0 ? C.teal : C.tealDim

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
            {seg.rows.map((r, i) => row(r, c => (c === 0 ? C.amber : i % 2 === 0 ? C.rowA : C.rowB), { sepColor: C.tealDeep }))}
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
        return <Shader module="./horizon.ts" values={busy}>{still}</Shader>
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
    // Only a row whose call is running reads the tools atom (and so redraws on every tool call); a finished one
    // draws from `finished`, and one from before this load from its own props.
    const id = e.props.tool_use_id
    const watch = !finished.has(id) && (e.props.isRunning || running.has(id))
    const call: Pick<ToolEntry, 'ms' | 'state'> | undefined =
      finished.get(id) ??
      (watch
        ? (await read($, toolsAtom)).find(x => x.id === id)
        : e.props.isRunning
          ? undefined
          : { ms: null, state: e.props.isErrored ? 'ERR' : 'OK' })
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

  // ── Backdrop grid and corner brackets (fullscreen only) ──────────────────
  on('ui.render', { component: 'Underlay' }, async ($, e, next) => {
    if (e.surface !== 'terminal') return next(e)
    const { Box, Text } = $.ui.resolve(e)
    // Static grid: no tick read, so it redraws only on resize.
    const { columns, rows } = e.props

    const glyphAt = (r: number, c: number): [string, string] | null => {
      const last = columns - 1
      const bottom = rows - 1
      // Corner brackets.
      if ((r === 0 || r === bottom) && (c < 6 || c > last - 6)) return ['━', C.tealDim]
      if ((c === 0 || c === last) && (r < 3 || r > bottom - 3)) return ['┃', C.tealDim]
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
