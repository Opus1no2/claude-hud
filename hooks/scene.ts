// The still scene: what mobile and Reduce Motion show in place of the solar system shader.
// A 1600x1000 field (slice) drawn from the same numbers as hologram.ts at time 0: the sun, the eight planets where
// they start, each orbit a hairline with a braille track of dot pairs, the asteroid belt, Saturn's ring, a reticle
// on Earth, over the teal grid with faint stars. Built once, when the module loads.

const CX = 800
const CY = 470 // the sun: 30 above the window's middle
const HS = 1.15
const TILT = 0.3
const TAU = Math.PI * 2
const SUN_R = 24

// Orbit radius, radius, where it starts (radians), color.
const PLANETS = [
  [62, 2.6, 0.5, '#a8a199'],
  [92, 4.2, 2.1, '#f5d48f'],
  [124, 4.6, 4, '#4d99ff'],
  [158, 3.4, 5.3, '#f57340'],
  [234, 10.5, 1, '#e6bd8a'],
  [298, 8.5, 2.7, '#f2d999'],
  [356, 6.2, 4.4, '#8fe6f2'],
  [408, 6, 0.2, '#5280ff'],
] as const

// A small seeded generator, so the scene is the same every load.
let seed = 0x51ed270b
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296
}
const n = (v: number) => (Math.round(v * 10) / 10).toString()
// A point on the orbit plane at radius r and angle a, in the field's units (before the 1.15 scale).
const at = (r: number, a: number) => [CX + Math.cos(a) * r, CY - Math.sin(a) * r * TILT] as const

const out: string[] = []
const add = (s: string) => out.push(s)

add(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice">`)
add(`<style>
.corona { animation: corona 6s ease-in-out infinite; transform-origin: ${CX}px ${CY}px; }
@keyframes corona { 0%, 100% { opacity: 0.8; } 50% { opacity: 1; } }
</style>`)

let defs = `<radialGradient id="space" cx="50%" cy="47%" r="70%"><stop offset="0%" stop-color="#0a2a33"/><stop offset="45%" stop-color="#05141b"/><stop offset="100%" stop-color="#010507"/></radialGradient>
<pattern id="minor" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#0a2a31" stroke-width="0.9"/></pattern>
<pattern id="major" width="200" height="200" patternUnits="userSpaceOnUse"><path d="M200 0H0V200" fill="none" stroke="#0f3b44" stroke-width="1.2"/></pattern>
<radialGradient id="sun" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#fff6dc"/><stop offset="70%" stop-color="#ffd27a"/><stop offset="100%" stop-color="#ffc766"/></radialGradient>
<radialGradient id="corona" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffc766" stop-opacity="0.75"/><stop offset="25%" stop-color="#ffc766" stop-opacity="0.25"/><stop offset="100%" stop-color="#ffc766" stop-opacity="0"/></radialGradient>
<linearGradient id="streak" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#fff6dc" stop-opacity="0"/><stop offset="50%" stop-color="#fff6dc" stop-opacity="0.6"/><stop offset="100%" stop-color="#fff6dc" stop-opacity="0"/></linearGradient>`
// Each planet lit from the sun: its gradient's bright focus leans toward the sun.
PLANETS.forEach(([R, , a, color], i) => {
  const dx = -Math.cos(a)
  const dy = Math.sin(a) * TILT
  const k = Math.hypot(dx, dy) || 1
  const far = Math.sin(a) > 0 ? 0.25 : 0.4
  defs += `<radialGradient id="p${i}" cx="50%" cy="50%" r="60%" fx="${n(50 + (dx / k) * 30)}%" fy="${n(50 + (dy / k) * 30)}%"><stop offset="0%" stop-color="${color}"/><stop offset="${far > 0.3 ? 55 : 75}%" stop-color="${color}" stop-opacity="0.85"/><stop offset="100%" stop-color="#05101a"/></radialGradient>`
  void R
})
add(`<defs>${defs}</defs>`)

// ── Space and stars ─────────────────────────────────────────────────────────
add(`<rect width="1600" height="1000" fill="url(#space)"/><rect width="1600" height="1000" fill="url(#minor)"/><rect width="1600" height="1000" fill="url(#major)"/>`)
{
  let s = ''
  for (let i = 0; i < 260; i++) {
    s += `<circle cx="${n(rand() * 1600)}" cy="${n(rand() * 1000)}" r="${n(0.4 + rand() * rand() * 1.3)}" fill-opacity="${n(0.15 + rand() * 0.35)}"/>`
  }
  add(`<g fill="#cfeeff">${s}</g>`)
}

let sys = `<g transform="translate(${CX} ${CY}) scale(${HS}) translate(${-CX} ${-CY})">`

// ── Orbits: a hairline and a braille track of dot pairs each ─────────────────
{
  let hair = ''
  let near = ''
  let farDots = ''
  for (const [R] of PLANETS) {
    hair += `<ellipse cx="${CX}" cy="${CY}" rx="${R}" ry="${n(R * TILT)}"/>`
    const cells = Math.floor(R / 3.2)
    for (let i = 0; i < cells; i++) {
      const a = ((i + 0.5) / cells) * TAU
      for (const rr of [R - 2.2, R + 2.2]) {
        const [x, y] = at(rr, a)
        const dot = `M${n(x)} ${n(y)}h0`
        if (Math.sin(a) > 0) farDots += dot
        else near += dot
      }
    }
  }
  sys += `<g fill="none" stroke="#2ad8ee" stroke-linecap="round"><g stroke-opacity="0.25" stroke-width="0.6">${hair}</g><path d="${farDots}" stroke-width="1.5" stroke-opacity="0.3"/><path d="${near}" stroke-width="1.5" stroke-opacity="0.55"/></g>`
}

// ── The asteroid belt ───────────────────────────────────────────────────────
{
  let d = ''
  for (let i = 0; i < 280; i++) {
    const [x, y] = at(188 + rand() * 20, rand() * TAU)
    d += `M${n(x)} ${n(y)}h0`
  }
  sys += `<path d="${d}" stroke="#9ea2a8" stroke-width="1" stroke-linecap="round" stroke-opacity="0.5"/>`
}

// ── The planets behind the sun's middle, the sun, then the planets in front ──
const planet = (i: number) => {
  const [R, pr, a] = PLANETS[i]!
  const [x, y] = at(R, a)
  const r = pr * (1 - 0.08 * Math.sin(a))
  let s = ''
  if (i === 5) {
    // Saturn's ring around it
    s += `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(r * 1.9)}" ry="${n(r * 1.9 * TILT * 1.4)}" fill="none" stroke="#d9c799" stroke-opacity="0.6" stroke-width="${n(r * 0.75)}"/>`
  }
  s += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="url(#p${i})"/>`
  if (i === 2) {
    // a reticle on Earth
    s += `<path d="M${n(x - 13)} ${n(y - 7)}V${n(y - 13)}H${n(x - 7)}M${n(x + 7)} ${n(y - 13)}H${n(x + 13)}V${n(y - 7)}M${n(x + 13)} ${n(y + 7)}V${n(y + 13)}H${n(x + 7)}M${n(x - 7)} ${n(y + 13)}H${n(x - 13)}V${n(y + 7)}" fill="none" stroke="#2ad8ee" stroke-width="1"/>`
  }
  return s
}
PLANETS.forEach(([, , a], i) => {
  if (Math.sin(a) > 0) sys += planet(i)
})
sys += `<circle class="corona" cx="${CX}" cy="${CY}" r="150" fill="url(#corona)"/>`
sys += `<rect x="${CX - 140}" y="${CY - 1.5}" width="280" height="3" fill="url(#streak)"/>`
sys += `<circle cx="${CX}" cy="${CY}" r="${SUN_R}" fill="url(#sun)"/>`
PLANETS.forEach(([, , a], i) => {
  if (Math.sin(a) <= 0) sys += planet(i)
})
sys += `</g>`
add(sys)
add(`</svg>`)

export const SCENE = out.join('\n')
