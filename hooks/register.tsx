import { atom, read, update } from 'claude-code'
import type { Register, RenderChildren } from 'claude-code'

import type { ToolEntry, Turn } from '../types'

import { COLOR_PROBLEMS, LOOKS, SCENE } from './look'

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

export const register: Register = on => {
  // Transparent: the terminal's own background shows through the panel.
  const paneLook = { id: PANE, title: 'SYS.HUD', backgroundColor: 'transparent' }

  // Rasters drawn this load, repainted by the frame loop until one is unmounted.
  const live = new Map<string, { requestId: string; key: string; paint: (t: number) => string }>()
  let level = 0.2
  let isWorkingNow = false
  const startedAt = Date.now()
  let lastFrameAt = startedAt
  let inFlight = false

  on('session.start', async ($, e, next) => {
    await update($, sessionAtom, v => (v === 0 ? Date.now() : v))
    await $.command.register({ name: 'hud', description: 'Open the SYS.HUD telemetry panel' })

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

    $.clock.every(TICK_MS, () => {
      void update($, tickAtom, n => (n + 1) % 1_000_000)
    })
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

  on('command.run', { command: 'hud' }, async $ => {
    await $.ui.open(paneLook)
    return { text: 'SYS.HUD online.' }
  })

  // ── Telemetry ────────────────────────────────────────────────────────────
  on('prompt.submit', async ($, e, next) => {
    isWorkingNow = true
    await update($, workingAtom, () => true)
    await update($, turnAtom, () => ({ startedAt: Date.now(), endedAt: null }))
    return next(e)
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  on('turn.complete', async ($, e, next) => {
    isWorkingNow = false
    await update($, workingAtom, () => false)
    await update($, turnAtom, turn => ({ ...turn, endedAt: Date.now() }))
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    const started = Date.now()
    const entry: ToolEntry = { id: e.tool_use_id, tool: e.tool, target: targetOf(e), ms: null, state: 'RUN' }
    await update($, toolsAtom, list => [...list, entry].slice(-50)).catch(() => undefined)
    const ran = await next(e)
    const failed = ran.deny !== undefined || ran.isError === true
    await update($, toolsAtom, list =>
      list.map(one => (one.id === entry.id ? { ...one, ms: Date.now() - started, state: failed ? 'ERR' : 'OK' } : one)),
    ).catch(() => undefined)
    return ran
  }).catch(($, e, next) => (next.called ? undefined : next(e)))

  // ── The HUD panel ────────────────────────────────────────────────────────
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    if (e.surface !== 'terminal') {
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
        return (
          <Box flexDirection="column" gap={1}>
            <Text color={C.cyan} bold>◢ CLAUDE // SYS.HUD ◣</Text>
            <Box flexDirection="row" gap={2}>
              <Svg source={gaugeSvg(okRatio, count, isWorking)} alt={`${count} tool calls, ${(okRatio * 100).toFixed(0)}% succeeded`} isInteractive />
              <Box flexDirection="column">
                {readouts.map(([label, value, color]) => (
                  <Box flexDirection="column">
                    <Text color={C.tealDim}>{label}</Text>
                    <Text color={color} bold>{value}</Text>
                  </Box>
                ))}
              </Box>
            </Box>
            <Text color={C.teal} bold>▌SIGNAL PROCESSING</Text>
            {table.length === 0 && <Text color={C.tealDim}>awaiting telemetry…</Text>}
            {table.map(({ x, isNewest, color }) => (
              <Box flexDirection="row" gap={1}>
                <Text color={isNewest ? C.amber : C.rowA} bold={isNewest}>{x.tool}</Text>
                <Text color={C.rowB}>{cut(x.target, 28).trimEnd()}</Text>
                <Text color={C.tealDim}>{x.ms === null ? '…' : `${x.ms}ms`}</Text>
                <Text color={color} bold>{x.state}</Text>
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
    const tick = await read($, tickAtom)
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
    const tick = await read($, tickAtom)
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
    const tick = e.props.onScreen === null ? 0 : await read($, tickAtom)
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
  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    if (e.surface !== 'desktop' && e.surface !== 'mobile') return next(e)
    if (e.props.scene !== 'sys-hud') return next(e)
    const { Svg } = $.ui.resolve(e)
    return <Svg source={SCENE} alt="A dark teal HUD grid with a radar sweep, readout bars and a slow scan line" isInteractive />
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
    const tick = await read($, tickAtom)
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
    const tick = await read($, tickAtom)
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
