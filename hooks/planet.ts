// SYS.HUD // PLANET: a giant world's limb across the top of the window, seen from orbit.
// The planet fills the top band, lit from low on the right: cloud bands on its day side, a faint holographic
// lat-long grid and amber points of light on its night side, and a cyan atmosphere glowing along its rim. A broad
// tilted ring system sweeps down across the margins, hidden where its far half passes behind the planet. A moon
// crosses slowly in front, every three minutes. The dashboard grid lies beneath, with a few stars.
// Pointer: the grid brightens near it, and each press sends out one thin shockwave.
// `busy` (0 to 1, set while Claude works): the atmosphere burns brighter.
import {
  abs, atan, clamp, composer, cos, dot, exp, floor, fract, fwidth, int, length, max, min, mix, normalize,
  picture, pointers, shader, sin, size, smoothstep, sqrt, step, time, unsigned, values, vec2, vec3, vec4,
} from 'claude-code/shader'

const knobs = values({ busy: [0, 1] })

const VW = 1600
const VH = 1000
const TAU = 6.283185307
// The planet: its radius, and its middle (field units, y up) so its lowest point sits 250 above the window's middle.
const RP = 950
const PX = -120
const PY = 250 + RP
// The ring: its plane's tilt (depth over width), its turn on screen, its inner and outer radii.
const RING_TILT = 0.22
const RING_TURN = 0.35
const RING_IN = 1.7 * RP
const RING_OUT = 2.25 * RP
const MOON_R = 34

const CYAN = vec3(0.16, 0.86, 0.95)
const ICE = vec3(0.72, 0.96, 1)
const AMBER = vec3(1, 0.6, 0.2)
const DAY = vec3(0.55, 0.82, 0.9)
const NIGHT = vec3(0.015, 0.05, 0.07)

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
const pow4 = (x: number) => x * x * x * x
const gridLine = (val: number) => {
  const w = max(fwidth(val), 0.0001)
  return (1 - smoothstep(0.4, 1.4, min(fract(val), 1 - fract(val)) / w)) * (1 - smoothstep(0.25, 0.5, w))
}

const world = picture(p => {
  const s = max(size.x / VW, size.y / VH)
  const q = p.point
  const v = vec2((q - size * 0.5) / s)
  const aa = (1.25 * p.px) / s
  const busy = knobs.busy
  const t = time
  const sun = normalize(vec3(0.6, -0.45, 0.4))

  let lit = 0
  let shock = 0
  for (const f of pointers) {
    const here = 1 - clamp(f.gone / 0.6, 0, 1)
    const d = length(vec2(v - vec2((f.at - size * 0.5) / s)))
    lit = max(lit, exp(-d / 170) * here)
    const fadeS = clamp(1 - f.age / 0.85, 0, 1)
    shock = max(shock, exp(-abs(d - f.age * 760) / 2.2) * fadeS * fadeS * f.down)
  }

  // ── The ground: deep teal, the dashboard grid, a few stars ───────────────
  let col = vec3(mix(vec3(0.02, 0.06, 0.08), vec3(0.004, 0.014, 0.022), smoothstep(0, 1000, length(v))))
  const gx = abs(fract(v.x / 40 + 0.5) - 0.5) * 40
  const gy = abs(fract((v.y - 20) / 40 + 0.5) - 0.5) * 40
  const bx = abs(fract(v.x / 200 + 0.5) - 0.5) * 200
  const by = abs(fract((v.y - 100) / 200 + 0.5) - 0.5) * 200
  const minor = max(line(gx, 0.45, aa), line(gy, 0.45, aa))
  const major = max(line(bx, 0.6, aa), line(by, 0.6, aa))
  col = vec3(col + vec3(0.03, 0.12, 0.13) * (minor * 0.45 + major * 0.85) * (1 + 2.2 * lit))
  const sc = vec2(floor(v / 46))
  const s1 = hash(sc.x, sc.y)
  const spos = vec2((sc + vec2(0.1 + 0.8 * s1, 0.1 + 0.8 * hash(sc.x + 31, sc.y))) * 46)
  let glow = vec3(ICE * step(0.72, hash(sc.x + 3, sc.y + 61)) * line(length(vec2(v - spos)), 0.55, aa) * 0.3)

  // ── The planet ───────────────────────────────────────────────────────────
  const d = vec2(v - vec2(PX, PY))
  const dl = length(d)
  const inP = 1 - smoothstep(RP - aa, RP, dl)
  const nz = sqrt(max(1 - (dl * dl) / (RP * RP), 0))
  const n = vec3(d.x / RP, d.y / RP, nz)
  const lambert = dot(n, sun)
  const day = smoothstep(-0.08, 0.25, lambert)
  // Where on the surface: latitude and a slowly turning longitude.
  const lat = n.y
  const lon = atan(n.x, n.z) + t * 0.004
  const cloud = 0.5 + 0.5 * sin(lat * 34 + sin(lon * 3 + lat * 5) * 1.4 + sin(lon * 11) * 0.25)
  const surface = vec3(mix(vec3(0.12, 0.3, 0.38), DAY, cloud * 0.7 + 0.15))
  let planet = vec3(mix(NIGHT, surface * max(lambert, 0), day))
  // The night side: a holographic grid, and amber points of light.
  const latG = gridLine(lat * 14)
  const lonG = gridLine((lon / TAU) * 48)
  const nightSide = 1 - day
  planet = vec3(planet + CYAN * max(latG, lonG) * 0.22 * nightSide * nz)
  const cell = vec2(floor(lon * 160), floor(lat * 120))
  const city = step(0.93, hash(cell.x, cell.y)) * (0.6 + 0.4 * sin(t * 0.4 + hash(cell.y, cell.x) * 30))
  planet = vec3(planet + AMBER * city * 0.5 * nightSide * nz)
  // A rim of air on the inside of the limb.
  const rimLit = 0.35 + 0.65 * max(dot(normalize(vec3(d.x, d.y, 0)), sun), 0)
  planet = vec3(planet + CYAN * pow4(1 - nz) * 0.9 * rimLit)
  col = vec3(mix(col, planet, inP))
  // The atmosphere outside the limb.
  const over = max(dl - RP, 0)
  glow = vec3(glow + CYAN * (exp(-over / 14) * 0.8 + exp(-over / 70) * 0.22) * rimLit * (1 - inP) * (1 + 0.6 * busy))

  // ── The ring: broad, banded, its far half behind the planet ─────────────
  const cr = cos(RING_TURN)
  const sr = sin(RING_TURN)
  const lx = d.x * cr + d.y * sr
  const ly = -d.x * sr + d.y * cr
  const rq = length(vec2(lx, ly / RING_TILT))
  const band = smoothstep(RING_IN, RING_IN + 12, rq) * smoothstep(RING_OUT, RING_OUT - 12, rq)
  const grooves = 0.45 + 0.35 * sin(rq * 0.09) + 0.2 * step(0.5, hash(floor(rq / 23), 5))
  const gap = 1 - (smoothstep(1.92 * RP, 1.93 * RP, rq) * smoothstep(1.98 * RP, 1.97 * RP, rq))
  const farHalf = step(0, ly)
  const ringCov = band * grooves * gap * 0.5 * (1 - farHalf * inP)
  col = vec3(mix(col, vec3(0.62, 0.8, 0.86), ringCov))
  glow = vec3(glow + CYAN * line(abs(rq - RING_OUT) * RING_TILT, 0.5, aa) * 0.5 * (1 - farHalf * inP))

  // ── The moon, crossing in front ────────────────────────────────────────
  const mx = -1000 + fract(t / 180 + 0.35) * 2000
  const mPos = vec2(mx, 330 - (mx / 1000) * (mx / 1000) * 140)
  const md = vec2(v - mPos)
  const ml = length(md)
  const inM = 1 - smoothstep(MOON_R - aa, MOON_R, ml)
  const mz = sqrt(max(1 - (ml * ml) / (MOON_R * MOON_R), 0))
  const mLam = max(dot(vec3(md.x / MOON_R, md.y / MOON_R, mz), sun), 0)
  const crater = 1 - 0.25 * step(0.7, hash(floor(md.x / 6), floor(md.y / 6)))
  const moon = vec3(vec3(0.62, 0.7, 0.74) * (0.05 + 0.95 * mLam) * crater + CYAN * pow4(1 - mz) * 0.4)
  col = vec3(mix(col, moon, inM))

  // ── A field of light around the message box ──────────────────────────────
  const known = step(0.02, composer.z - composer.x)
  const ox = max(max(composer.x * size.x - q.x, q.x - composer.z * size.x), 0)
  const oy = max(max(composer.y * size.y - q.y, q.y - composer.w * size.y), 0)
  glow = vec3(glow + CYAN * exp(-length(vec2(ox, oy)) / 16) * known * (0.16 + 0.18 * busy))

  glow = vec3(glow + ICE * shock * 0.9)
  const light = vec3(vec3(1) - exp(vec3(glow * -1.2)))
  return vec4(vec3(col + light * (vec3(1) - col)), 1)
})

export default shader({ fps: 30, passes: [world] })
