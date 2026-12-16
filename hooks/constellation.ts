// SYS.HUD // CONSTELLATION: a network of data nodes spread over the dashboard grid, drifting slowly sideways.
// One node may stand in each cell of a 150-unit lattice, nudged off its middle and swaying a little; neighbours are
// joined by thin links, and packets of light run along the links. A few nodes are hubs, ringed and breathing.
// It covers the whole window evenly, so whatever the chat leaves bare is a complete piece of it.
// Pointer: links and grid brighten near it, and each press sends out one thin shockwave.
// `busy` (0 to 1, set while Claude works): a second packet runs on every link, and the hubs burn brighter.
import {
  abs, clamp, composer, dot, exp, floor, fract, int, length, max, min, mix,
  picture, pointers, range, shader, sin, size, smoothstep, step, time, unsigned, values, vec2, vec3, vec4,
} from 'claude-code/shader'

const knobs = values({ busy: [0, 1] })

const VW = 1600
const VH = 1000
const CELL = 150

const CYAN = vec3(0.16, 0.86, 0.95)
const ICE = vec3(0.72, 0.96, 1)
const AMBER = vec3(1, 0.58, 0.16)

const hash = (x: number, y: number) => {
  let a = int(int(x) * 0x2f6b4a9d + 0x51a3)
  const b = int((int(y) * 0x6d1c85e3) ^ (a >>> 9))
  a = int((a ^ (b << 5)) * 0x19e4b7a5)
  a = int(a ^ (a >>> 14))
  a = int((a + b) * 0x4b3d92c7)
  a = int(a ^ (a >>> 17))
  return unsigned(a) / 4294967296
}
const line = (d: number, w: number, aa: number) => 1 - smoothstep(w, w + aa, d)

const network = picture(p => {
  const s = max(size.x / VW, size.y / VH)
  const q = p.point
  const v = vec2((q - size * 0.5) / s)
  const aa = (1.25 * p.px) / s
  const busy = knobs.busy
  const t = time

  let lit = 0
  let shock = 0
  for (const f of pointers) {
    const here = 1 - clamp(f.gone / 0.6, 0, 1)
    const d = length(vec2(v - vec2((f.at - size * 0.5) / s)))
    lit = max(lit, exp(-d / 170) * here)
    const fadeS = clamp(1 - f.age / 0.85, 0, 1)
    shock = max(shock, exp(-abs(d - f.age * 760) / 2.2) * fadeS * fadeS * f.down)
  }

  // ── The ground: deep teal and the dashboard grid ─────────────────────────
  let col = vec3(mix(vec3(0.02, 0.06, 0.08), vec3(0.004, 0.014, 0.022), smoothstep(0, 1000, length(v))))
  const gx = abs(fract(v.x / 40 + 0.5) - 0.5) * 40
  const gy = abs(fract((v.y - 20) / 40 + 0.5) - 0.5) * 40
  const bx = abs(fract(v.x / 200 + 0.5) - 0.5) * 200
  const by = abs(fract((v.y - 100) / 200 + 0.5) - 0.5) * 200
  const minor = max(line(gx, 0.45, aa), line(gy, 0.45, aa))
  const major = max(line(bx, 0.6, aa), line(by, 0.6, aa))
  col = vec3(col + vec3(0.03, 0.12, 0.13) * (minor * 0.45 + major * 0.85) * (1 + 2.2 * lit))

  // ── The network, drifting slowly sideways ────────────────────────────────
  const w = vec2(v + vec2(t * 3, 0))
  const cell = vec2(floor(w / CELL))
  // A node: where it stands (xy), whether it is there (z), and whether it is a hub (w).
  const node = (cx: number, cy: number) => {
    const h1 = hash(cx, cy)
    const h2 = hash(cx + 17, cy + 5)
    const h3 = hash(cx + 3, cy + 29)
    const sway = vec2(sin(t * 0.11 + h1 * 20), sin(t * 0.09 + h2 * 20)) * 6
    return vec4(vec2((vec2(cx, cy) + vec2(0.2 + 0.6 * h1, 0.2 + 0.6 * h2)) * CELL + sway), step(0.22, h3), step(0.86, h3))
  }
  // The distance from w to a link, and how far along it the nearest point is.
  const seg = (a: vec2, b: vec2) => {
    const ab = vec2(b - a)
    const k = clamp(dot(vec2(w - a), ab) / max(dot(ab, ab), 0.001), 0, 1)
    return vec2(length(vec2(w - a - ab * k)), k)
  }
  // One packet on a link: a short bright dash at a place that runs from end to end.
  const packet = (a: vec2, b: vec2, phase: number) => {
    const at = vec2(mix(a, b, phase))
    return exp(-length(vec2(w - at)) / 2.2)
  }
  let links = 0
  let packets = 0
  let hot = 0
  let nodes = 0
  let hubs = 0
  for (const i of range(2)) {
    for (const j of range(2)) {
      const bx0 = cell.x - 1 + i
      const by0 = cell.y - 1 + j
      const n00 = node(bx0, by0)
      const n10 = node(bx0 + 1, by0)
      const n01 = node(bx0, by0 + 1)
      const n11 = node(bx0 + 1, by0 + 1)
      const lh = hash(bx0 + 101, by0 + 7)
      // Right, up, and now and then a diagonal.
      const onR = n00.z * n10.z * step(0.3, lh)
      const onU = n00.z * n01.z * step(0.3, fract(lh * 7.31))
      const onD = n00.z * n11.z * step(0.78, fract(lh * 3.17))
      const r = seg(n00.xy, n10.xy)
      const u = seg(n00.xy, n01.xy)
      const dg = seg(n00.xy, n11.xy)
      links = max(links, max(line(r.x, 0.45, aa) * onR, max(line(u.x, 0.45, aa) * onU, line(dg.x, 0.45, aa) * onD)))
      const ph = fract(t * (0.05 + 0.05 * lh) + lh * 9)
      packets = max(packets, max(packet(n00.xy, n10.xy, ph) * onR, max(packet(n00.xy, n01.xy, fract(ph + 0.37)) * onU, packet(n00.xy, n11.xy, fract(ph + 0.71)) * onD)))
      hot = max(hot, max(packet(n00.xy, n10.xy, fract(ph + 0.5)) * onR, packet(n00.xy, n01.xy, fract(ph + 0.87)) * onU) * busy)
      // The block's own corner node, and its hub ring.
      const nd = length(vec2(w - n00.xy))
      nodes = max(nodes, (line(nd, 2.2, aa) + exp(-nd / 6) * 0.35) * n00.z)
      const pulse = 0.6 + 0.4 * sin(t * 0.9 + lh * 30)
      hubs = max(hubs, (line(abs(nd - 9), 0.6, aa) + exp(-nd / 26) * 0.3 * pulse) * n00.w * n00.z)
    }
  }
  // The node in the cell up and right of the four blocks, which no block's corner covers.
  const far = node(cell.x + 1, cell.y + 1)
  const fd = length(vec2(w - far.xy))
  nodes = max(nodes, (line(fd, 2.2, aa) + exp(-fd / 6) * 0.35) * far.z)
  hubs = max(hubs, (line(abs(fd - 9), 0.6, aa) + exp(-fd / 26) * 0.3) * far.w * far.z)
  const edgeNodes = max(
    (line(length(vec2(w - node(cell.x + 1, cell.y).xy)), 2.2, aa)) * node(cell.x + 1, cell.y).z,
    (line(length(vec2(w - node(cell.x, cell.y + 1).xy)), 2.2, aa)) * node(cell.x, cell.y + 1).z,
  )
  nodes = max(nodes, edgeNodes)

  let glow = vec3(CYAN * links * 0.3 * (1 + 2.5 * lit))
  glow = vec3(glow + ICE * packets * 0.9 + AMBER * hot * 0.8)
  glow = vec3(glow + ICE * nodes * 0.85 + CYAN * hubs * (0.7 + 0.5 * busy))

  // ── A field of light around the message box ──────────────────────────────
  const known = step(0.02, composer.z - composer.x)
  const ox = max(max(composer.x * size.x - q.x, q.x - composer.z * size.x), 0)
  const oy = max(max(composer.y * size.y - q.y, q.y - composer.w * size.y), 0)
  glow = vec3(glow + CYAN * exp(-length(vec2(ox, oy)) / 16) * known * (0.16 + 0.18 * busy))

  glow = vec3(glow + ICE * shock * 0.9)
  const light = vec3(vec3(1) - exp(vec3(glow * -1.2)))
  return vec4(vec3(col + light * (vec3(1) - col)), 1)
})

export default shader({ fps: 30, passes: [network] })
