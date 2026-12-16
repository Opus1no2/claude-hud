// SYS.HUD // CORNER: a compact hologram anchored in the window's lower right, beside the chat.
// A wireframe globe turns inside a stack of engraved rings seen in perspective, standing on a projector pedestal
// whose beam carries light up through it, with an orbit of blue and amber lights. It is placed in points from the
// window's corner (not the field), so it stays in the corner at any size. The dashboard grid fills the rest.
// Pointer: the grid brightens near it, and each press sends out one thin shockwave.
// `busy` (0 to 1, set while Claude works) wakes the core: a fast amber ring spins up and the beam burns brighter.
import {
  abs, atan, clamp, composer, cos, exp, floor, fract, fwidth, int, length, max, min, mix,
  picture, pointers, shader, sin, size, smoothstep, sqrt, step, time, unsigned, values, vec2, vec3, vec4,
} from 'claude-code/shader'

const knobs = values({ busy: [0, 1] })

const VW = 1600
const VH = 1000
const TAU = 6.283185307
const TILT = 0.34
const RS = 105
// Where the core stands: this many points in from the right edge and up from the bottom, at a 1512x945 window.
const IN_X = 250
const UP_Y = 330
// Points per hologram unit at a 1512x945 window.
const UNIT = 0.6

const CYAN = vec3(0.16, 0.86, 0.95)
const ICE = vec3(0.7, 0.97, 1)
const BLUE = vec3(0.2, 0.48, 1)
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
const pow3 = (x: number) => x * x * x

const corner = picture(p => {
  const s = max(size.x / VW, size.y / VH)
  const q = p.point
  const v = vec2((q - size * 0.5) / s)
  const aa0 = (1.25 * p.px) / s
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
  const minor = max(line(gx, 0.45, aa0), line(gy, 0.45, aa0))
  const major = max(line(bx, 0.6, aa0), line(by, 0.6, aa0))
  col = vec3(col + vec3(0.03, 0.12, 0.13) * (minor * 0.45 + major * 0.85) * (1 + 2.2 * lit))
  let glow = vec3(0)

  // ── The hologram, in its own units about the core ───────────────────────
  const k = clamp(min(size.x / 1512, size.y / 945), 0.6, 1.3)
  const unit = UNIT * k
  const core = vec2(size.x - IN_X * k, UP_Y * k)
  const c = vec2((q - core) / unit)
  const aa = (1.25 * p.px) / unit
  const rc = length(c)
  // A soft pool of light under the whole piece, so it reads as one object.
  glow = vec3(glow + CYAN * exp(-length(vec2(c.x, c.y * 1.6)) / 260) * 0.12)

  // The globe.
  const inS = 1 - smoothstep(RS - aa, RS, rc)
  const zf = sqrt(max(RS * RS - rc * rc, 0)) / RS
  const nx = c.x / RS
  const ny = c.y / RS
  const tA = 0.38
  const sp = t * 0.22
  const globe = (z: number) => {
    const y1 = ny * cos(tA) - z * sin(tA)
    const z1 = ny * sin(tA) + z * cos(tA)
    const x2 = nx * cos(sp) + z1 * sin(sp)
    const z2 = z1 * cos(sp) - nx * sin(sp)
    const lat = y1 * 4.5
    const lon = (atan(z2, x2) / TAU + 0.5) * 18
    const dl = min(fract(lat), 1 - fract(lat)) / max(fwidth(lat), 0.0001)
    const dn = min(fract(lon), 1 - fract(lon)) / max(fwidth(lon), 0.0001)
    return max(1 - smoothstep(0.3, 1.4, dl), (1 - smoothstep(0.3, 1.4, dn)) * smoothstep(0.98, 0.9, abs(y1)))
  }
  const fres = pow3(1 - zf)
  glow = vec3(glow + inS * (CYAN * (globe(zf) * 0.75 + globe(-zf) * 0.2 + fres * 0.55) + BLUE * 0.05))
  glow = vec3(glow + ICE * line(abs(rc - RS), 0.6, aa) * 0.8)
  glow = vec3(glow + ICE * exp(-rc / (14 + 8 * busy)) * (0.9 + 0.6 * busy) * (0.8 + 0.2 * sin(t * 1.1)))
  glow = vec3(glow + CYAN * exp(-rc / 55) * 0.35 * (1 + busy))

  // The rings: x the screen distance to radius R, y where round it, z 1 on the far half, w the radius.
  const ell = (R: number, h: number) => {
    const ey = (c.y - h) / TILT
    const rr = length(vec2(c.x, ey))
    const cs = c.x / max(rr, 0.001)
    const sn = ey / max(rr, 0.001)
    return vec4(abs(rr - R) * sqrt(cs * cs + TILT * TILT * sn * sn), atan(ey, c.x) / TAU + 0.5, step(0, ey), rr)
  }
  const behind = (e: vec4) => 1 - e.z * (0.45 + 0.4 * inS)
  const e1 = ell(150, 0)
  const ticks1 = smoothstep(140, 141, e1.w) * smoothstep(148.5, 147.5, e1.w) * step(0.55, fract((e1.y + t * 0.012) * 96))
  glow = vec3(glow + CYAN * (line(e1.x, 0.6, aa) * 0.9 + ticks1 * 0.5) * behind(e1))
  const e2 = ell(180, 0)
  const g2 = fract(e2.y - t * 0.008) * 64
  const glyph = step(0.35, hash(floor(g2), 31)) * smoothstep(0.06, 0.12, min(fract(g2), 1 - fract(g2)))
  glow = vec3(glow + ICE * smoothstep(173, 174, e2.w) * smoothstep(187, 186, e2.w) * glyph * 0.42 * behind(e2))
  const e3 = ell(218, 0)
  const d3 = (e3.y + t * 0.01) * 40
  glow = vec3(glow + vec3(mix(CYAN, AMBER, step(fract(floor(d3) / 10), 0.01))) * line(e3.x, 0.9, aa) * step(0.35, fract(d3)) * 0.8 * behind(e3))
  const eb = ell(244, 0)
  glow = vec3(glow + AMBER * line(eb.x, 1.1, aa) * step(0.5, fract((eb.y - t * 0.05) * 24)) * busy * 0.9 * behind(eb))
  const e4 = ell(272, 0)
  glow = vec3(glow + CYAN * line(e4.x, 0.5, aa) * (0.3 + 0.7 * step(fract(e4.y * 3 + t * 0.006), 0.18)) * 0.8 * behind(e4))

  // The orbit of lights.
  const ce = ell(330, 0)
  const ci = floor((ce.y + t * 0.004) * 60)
  const at0 = ((ci + 0.5) / 60 - t * 0.004 - 0.5) * TAU
  const dd = length(vec2(c - vec2(cos(at0) * 330, sin(at0) * 330 * TILT)))
  const dotCol = vec3(mix(BLUE, AMBER, step(0.72, hash(ci, 43))))
  glow = vec3(glow + dotCol * (line(dd, 2.3, aa) + exp(-dd / 6) * 0.45) * step(0.25, hash(ci, 41)) * (1 - 0.5 * step(0, sin(at0))))

  // The pedestal and its beam.
  const pe = ell(178, -150)
  const pf = ell(130, -150)
  const pTicks = smoothstep(184, 185, pe.w) * smoothstep(194, 193, pe.w) * step(0.6, fract(pe.y * 120))
  glow = vec3(glow + CYAN * (line(pe.x, 0.8, aa) * 0.8 + pTicks * 0.35 + line(pf.x, 0.6, aa) * 0.6))
  glow = vec3(glow + CYAN * exp(-(pf.w * pf.w) / (130 * 130)) * 0.12 * (1 + busy))
  const beamV = smoothstep(-165, -140, c.y) * (1 - smoothstep(60, 270, c.y))
  const beam = exp(-abs(c.x) / (10 + (c.y + 150) * 0.12)) * beamV
  const rise = smoothstep(0.86, 1, fract(c.y / 60 - t * 0.45)) * exp(-abs(c.x) / 4) * beamV
  glow = vec3(glow + CYAN * beam * (0.16 + 0.22 * busy) + ICE * rise * 0.5)

  // ── A field of light around the message box ──────────────────────────────
  const known = step(0.02, composer.z - composer.x)
  const ox = max(max(composer.x * size.x - q.x, q.x - composer.z * size.x), 0)
  const oy = max(max(composer.y * size.y - q.y, q.y - composer.w * size.y), 0)
  glow = vec3(glow + CYAN * exp(-length(vec2(ox, oy)) / 16) * known * (0.16 + 0.18 * busy))

  glow = vec3(glow + ICE * shock * 0.9)
  const light = vec3(vec3(1) - exp(vec3(glow * -1.2)))
  return vec4(vec3(col + light * (vec3(1) - col)), 1)
})

export default shader({ fps: 30, passes: [corner] })
