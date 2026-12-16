// SYS.HUD // ANNO 3025: the solar system, in 3D.
// The sun burns at the middle; the eight planets run their orbits on a plane seen at a slow, drifting tilt, each one
// lit from the sun as a sphere, so the far ones show their day side and the near ones a crescent. Every orbit is a
// hairline with a track of small braille-like dot pairs, and the track glows for a stretch behind its planet.
// An asteroid belt turns between Mars and Jupiter, Saturn wears its ring, and a reticle follows Earth.
// The ground is the dashboard's teal grid, with faint stars behind it.
// Pointer: the grid and orbit tracks brighten near it, and each press sends out one thin shockwave.
// `busy` (0 to 1, set while Claude works) wakes the sun: its corona swells and burns brighter.
//
// Layout follows the still Svg: a 1600x1000 field laid over the window centred and filling it (slice).
import {
  abs, atan, clamp, composer, cos, dot, exp, floor, fract, int, length, max, min, mix, normalize,
  picture, pointers, range, shader, sin, size, smoothstep, sqrt, step, table, time, unsigned,
  values, vec2, vec3, vec4,
} from 'claude-code/shader'

const knobs = values({ busy: [0, 1] })

const VW = 1600
const VH = 1000
const TAU = 6.283185307
// The sun sits this far above the window's middle, in field units.
const SUN_Y = 30
// How large the system is drawn: its own numbers below are at 1.
const HS = 1.15
const SUN_R = 24

// Each planet: orbit radius, seconds a lap, radius, where it starts (radians).
const ORBITS = table([
  [62, 24, 2.6, 0.5],
  [92, 61, 4.2, 2.1],
  [124, 100, 4.6, 4],
  [158, 188, 3.4, 5.3],
  [234, 300, 10.5, 1],
  [298, 480, 8.5, 2.7],
  [356, 720, 6.2, 4.4],
  [408, 960, 6, 0.2],
])
const COLORS = table([
  [0.66, 0.63, 0.6],
  [0.96, 0.83, 0.56],
  [0.3, 0.6, 1],
  [0.96, 0.45, 0.25],
  [0.9, 0.74, 0.54],
  [0.95, 0.85, 0.6],
  [0.56, 0.9, 0.95],
  [0.32, 0.5, 1],
])

const CYAN = vec3(0.16, 0.86, 0.95)
const ICE = vec3(0.72, 0.96, 1)
const SUN = vec3(1, 0.78, 0.4)
const SUN_CORE = vec3(1, 0.96, 0.86)

// An integer stir of two lanes into a number from 0 to 1.
const hash = (x: number, y: number) => {
  let a = int(int(x) * 0x2f6b4a9d + 0x51a3)
  const b = int((int(y) * 0x6d1c85e3) ^ (a >>> 9))
  a = int((a ^ (b << 5)) * 0x19e4b7a5)
  a = int(a ^ (a >>> 14))
  a = int((a + b) * 0x4b3d92c7)
  a = int(a ^ (a >>> 17))
  return unsigned(a) / 4294967296
}

// x cubed.
const pow3 = (x: number) => x * x * x

// Coverage of a line of half width w at distance d, softened over aa.
const line = (d: number, w: number, aa: number) => 1 - smoothstep(w, w + aa, d)

const solar = picture(p => {
  const s = max(size.x / VW, size.y / VH)
  const q = p.point
  const v = vec2((q - size * 0.5) / s)
  const aa0 = (1.25 * p.px) / s
  const busy = knobs.busy
  const t = time

  // ── The pointer: a light that follows it, and one shockwave a press ────────
  let lit = 0
  let shock = 0
  for (const f of pointers) {
    const here = 1 - clamp(f.gone / 0.6, 0, 1)
    const pv = vec2((f.at - size * 0.5) / s)
    const d = length(vec2(v - pv))
    lit = max(lit, exp(-d / 150) * here)
    const fadeS = clamp(1 - f.age / 0.85, 0, 1)
    shock = max(shock, exp(-abs(d - f.age * 760) / 2.2) * fadeS * fadeS * f.down)
  }

  // ── The ground: deep teal falling to black, a grid that brightens near the pointer, faint stars ──
  const r0 = length(vec2(v.x, v.y - SUN_Y))
  let col = vec3(mix(vec3(0.02, 0.065, 0.085), vec3(0.004, 0.016, 0.024), smoothstep(150, 1050, r0)))
  col = vec3(col + vec3(0, 0.04, 0.065) * exp(-r0 / 430))
  const gx = abs(fract(v.x / 40 + 0.5) - 0.5) * 40
  const gy = abs(fract((v.y - 20) / 40 + 0.5) - 0.5) * 40
  const bx = abs(fract(v.x / 200 + 0.5) - 0.5) * 200
  const by = abs(fract((v.y - 100) / 200 + 0.5) - 0.5) * 200
  const minor = max(line(gx, 0.45, aa0), line(gy, 0.45, aa0))
  const major = max(line(bx, 0.6, aa0), line(by, 0.6, aa0))
  col = vec3(col + vec3(0.03, 0.12, 0.13) * (minor * 0.45 + major * 0.85) * (1 + 2.2 * lit))
  const sc = vec2(floor(v / 46))
  const s1 = hash(sc.x, sc.y)
  const s2 = hash(sc.x + 31, sc.y + 7)
  const spos = vec2((sc + vec2(0.1 + 0.8 * s1, 0.1 + 0.8 * s2)) * 46)
  const sd = length(vec2(v - spos))
  const star = step(0.62, hash(sc.x + 3, sc.y + 61)) * (line(sd, 0.45 + 0.7 * s2 * s2, aa0) * 0.7 + exp(-sd / 1.8) * 0.25)
  col = vec3(col + vec3(mix(ICE, SUN_CORE, s1)) * star * (0.35 + 0.25 * sin(t * 0.5 + s1 * 40)))

  let glow = vec3(0)

  // ── The system: everything below is in its own units, centred on the sun ──
  const c = vec2(vec2(v.x, v.y - SUN_Y) / HS)
  const aa = aa0 / HS
  const rc = length(c)
  // The camera's tilt drifts slowly, so the system turns its face a little toward you and away.
  const tilt = 0.3 + 0.05 * sin(t * 0.035)
  const lean = sqrt(1 - tilt * tilt)
  // In the orbit plane: this pixel's radius and angle, and how far a screen pixel is there.
  const ex = c.x
  const ey = c.y / tilt
  const rr = length(vec2(ex, ey))
  const ang = atan(ey, ex)
  const cs = ex / max(rr, 0.001)
  const sn = ey / max(rr, 0.001)
  const squash = sqrt(cs * cs + tilt * tilt * sn * sn)
  const far = step(0, ey)

  // The sun: a disc, with grain and a corona that swells while Claude works.
  const sunDisc = 1 - smoothstep(SUN_R - aa, SUN_R, rc)
  const grain = hash(floor(c.x / 3 + t * 0.3), floor(c.y / 3)) * 0.12
  const limb = sqrt(max(1 - (rc * rc) / (SUN_R * SUN_R), 0))
  col = vec3(mix(col, vec3(mix(SUN, SUN_CORE, limb)) * (0.85 + grain), sunDisc))
  glow = vec3(glow + SUN * (exp(-rc / (34 + 14 * busy)) * (0.9 + 0.5 * busy) + exp(-rc / 140) * 0.14))
  glow = vec3(glow + SUN_CORE * exp(-abs(c.y) / 1.4) * exp(-abs(c.x) / 120) * 0.25 * (1 + busy))

  // The asteroid belt: sparse grains in a band, turning slowly.
  const belt = smoothstep(186, 192, rr) * smoothstep(210, 204, rr)
  const ba = fract((ang / TAU) + t * 0.0016) * 420
  const bi = floor(ba)
  const bRow = floor((rr - 186) / 4)
  const grainOn = step(0.7, hash(bi, bRow + 90))
  const gpos = vec2(fract(ba) - (0.2 + 0.6 * hash(bi, bRow + 3)), fract((rr - 186) / 4) - 0.5)
  const bd = length(vec2(gpos.x * TAU * rr / 420 * squash, gpos.y * 4 * squash))
  glow = vec3(glow + vec3(0.6, 0.62, 0.66) * belt * grainOn * line(bd, 0.5, aa) * 0.45 * (1 - 0.4 * far))


  // Where a planet stands on screen this frame, and whether it is behind the sun's disc.
  const planetAt = (i: number) => {
    const o = ORBITS.at(i)
    const theta = o.w + (TAU * t) / o.y
    return vec4(cos(theta) * o.x, sin(theta) * o.x * tilt, o.z * (1 - 0.08 * sin(theta)), step(0, sin(theta)) * sunDisc)
  }
  // Saturn's ring: its far half is drawn before the planets, its near half after.
  const sat = planetAt(5)
  const sdp = vec2(c - sat.xy)
  const rq = length(vec2(sdp.x, sdp.y / (tilt * 1.4)))
  const ringCov = smoothstep(sat.z * 1.45, sat.z * 1.55, rq) * smoothstep(sat.z * 2.35, sat.z * 2.2, rq) * (1 - sat.w) * 0.8
  const ringCol = vec3(vec3(0.85, 0.78, 0.6) * (0.35 + 0.4 * step(0.5, fract((rq / sat.z) * 3))))
  const ringBack = step(0, sdp.y)
  col = vec3(mix(col, ringCol, ringCov * ringBack))

  // ── Orbits and planets ─────────────────────────────────────────────────
  for (const i of range(8)) {
    const o = ORBITS.at(i)
    const R = o.x
    const theta = o.w + (TAU * t) / o.y
    const pc = vec3(COLORS.at(i))

    // The orbit: a hairline, and a braille track of dot pairs either side of it.
    const behindSun = far * sunDisc
    const hair = line(abs(rr - R) * squash, 0.3, aa)
    const cells = floor(R / 3.2)
    const cf = (ang / TAU + 0.5) * cells
    const along = (fract(cf) - 0.5) * (TAU * R) / cells
    const across = abs(abs(rr - R) - 2.2)
    const dots = line(length(vec2(along, across)) * squash, 0.75, aa)
    // The track glows for a stretch behind the planet.
    const lag = fract((theta - ang) / TAU)
    const trail = exp(-lag * 9) * smoothstep(0, 0.01, lag)
    const track = (hair * 0.3 + dots * 0.45) * (1 - 0.45 * far) * (1 - behindSun) * (0.7 + 2.2 * trail + 1.5 * lit)
    glow = vec3(glow + vec3(mix(CYAN, pc, 0.25 + 0.5 * trail)) * track)

    // The planet: a sphere lit from the sun, a little larger when near.
    const X = cos(theta) * R
    const Y = sin(theta) * R * tilt
    const Z = -sin(theta) * R * lean
    const pr = o.z * (1 - 0.08 * sin(theta))
    const dp = vec2(c - vec2(X, Y))
    const dl = length(dp)
    const cover = (1 - smoothstep(pr - aa, pr, dl)) * (1 - step(Z, 0) * sunDisc)
    const nz = sqrt(max(1 - (dl * dl) / (pr * pr), 0))
    const L = normalize(vec3(-X, -Y, -Z))
    const lambert = max(dot(vec3(dp.x / pr, dp.y / pr, nz), L), 0)
    // Jupiter and Saturn are banded.
    const banded = step(3.5, i) * step(i, 5.5)
    const bands = 1 - banded * 0.18 * (0.5 + 0.5 * sin((dp.y / pr) * 14 + i))
    const body = vec3(pc * (0.06 + 0.94 * lambert) * bands + CYAN * pow3(1 - nz) * 0.35)

    col = vec3(mix(col, body, cover))
    glow = vec3(glow + pc * exp(-dl / (pr * 1.6)) * 0.12 * (1 - cover))

  }

  col = vec3(mix(col, ringCol, ringCov * (1 - ringBack)))

  // A reticle on Earth: four corner brackets.
  const earth = planetAt(2)
  const box = vec2(abs(vec2(c - earth.xy)))
  const corner = step(9, max(box.x, box.y)) * step(max(box.x, box.y), 14) * step(7, min(box.x, box.y))
  const edge = max(line(abs(box.x - 13), 0.5, aa), line(abs(box.y - 13), 0.5, aa))
  glow = vec3(glow + CYAN * edge * corner * 0.9 * (1 - earth.w))

  // ── A field of light around the message box ──────────────────────────────
  const known = step(0.02, composer.z - composer.x)
  const ox = max(max(composer.x * size.x - q.x, q.x - composer.z * size.x), 0)
  const oy = max(max(composer.y * size.y - q.y, q.y - composer.w * size.y), 0)
  const ob = length(vec2(ox, oy))
  glow = vec3(glow + CYAN * exp(-ob / 16) * known * (0.16 + 0.18 * busy))

  glow = vec3(glow + ICE * shock * 0.9)

  // Light adds as a screen, so it never clips to flat white.
  const light = vec3(vec3(1) - exp(vec3(glow * -1.2)))
  return vec4(vec3(col + light * (vec3(1) - col)), 1)
})

export default shader({ fps: 30, passes: [solar] })
