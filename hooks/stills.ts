// Still scenes for the five layout-friendly backdrops: what mobile and Reduce Motion show in place of each shader,
// and what each shader stands on. Each is a 1600x1000 field (slice) on the dashboard's teal grid, drawn from the
// same numbers as its shader at time 0, more simply. Built once, when the module loads.

const TAU = Math.PI * 2
const n = (v: number) => (Math.round(v * 10) / 10).toString()

// A small seeded generator, so each scene is the same every load.
const generator = (start: number) => {
  let seed = start
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

// The shared ground: deep teal falling to black, and the two-size grid.
const GROUND_DEFS = `<radialGradient id="ground" cx="50%" cy="50%" r="70%"><stop offset="0%" stop-color="#0a2a33"/><stop offset="45%" stop-color="#05141b"/><stop offset="100%" stop-color="#010507"/></radialGradient>
<pattern id="minor" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#0a2a31" stroke-width="0.9"/></pattern>
<pattern id="major" width="200" height="200" patternUnits="userSpaceOnUse"><path d="M200 0H0V200" fill="none" stroke="#0f3b44" stroke-width="1.2"/></pattern>`
const GROUND = `<rect width="1600" height="1000" fill="url(#ground)"/><rect width="1600" height="1000" fill="url(#minor)"/><rect width="1600" height="1000" fill="url(#major)"/>`
const svg = (defs: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice"><defs>${GROUND_DEFS}${defs}</defs>${body}</svg>`
const stars = (rand: () => number, count: number, maxY: number) => {
  let s = ''
  for (let i = 0; i < count; i++) {
    s += `<circle cx="${n(rand() * 1600)}" cy="${n(rand() * maxY)}" r="${n(0.35 + rand() * 0.6)}" fill-opacity="${n(0.15 + rand() * 0.35)}"/>`
  }
  return `<g fill="#cfeeff">${s}</g>`
}

// ── Horizon: a perspective floor to a glowing horizon, a holographic globe rising behind it ──
// The globe the horizon shader turns, drawn still: the same sphere, tilt and rings (horizon.ts), with its back
// lines left out. The shader draws the sky over it and its own turning lines, so the two never sit together.
const globe = (HY: number) => {
  const R = 150
  const cx = 800
  const cy = 500 - (170 + 40)
  let lines = ''
  for (const k of [-3, -2, -1, 0, 1, 2, 3]) {
    const phi = (k * Math.PI) / 8
    // Seen level, each latitude is a straight line across the sphere.
    const y = cy - Math.sin(phi) * R
    const rx = Math.cos(phi) * R
    lines += `M${n(cx - rx)} ${n(y)}H${n(cx + rx)}`
  }
  for (const k of [-3, -2, -1, 1, 2, 3]) {
    const rx = Math.abs(Math.sin((k * Math.PI) / 8)) * R
    lines += `M${cx} ${cy - R}A${n(rx)} ${R} 0 0 ${k > 0 ? 1 : 0} ${cx} ${cy + R}`
  }
  lines += `M${cx} ${cy - R}V${cy + R}`
  // Each ring as a row of small round dots along its path.
  const ring = (r: number, flat: number, angle: number, opacity: number) =>
    `<ellipse cx="${cx}" cy="${cy}" rx="${r}" ry="${n(r * flat)}" transform="rotate(${n((-angle * 180) / Math.PI)} ${cx} ${cy})" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="0.01 7" stroke-opacity="${opacity * 1.6}"/>`
  return (
    `<g clip-path="url(#above)" fill="none" stroke="#2de2f0" stroke-width="0.6">` +
    `<circle cx="${cx}" cy="${cy}" r="${R}" stroke-width="40" stroke-opacity="0.05"/><circle cx="${cx}" cy="${cy}" r="${R}" stroke-width="1" stroke="#b8f9ff" stroke-opacity="0.7"/>` +
    `<path d="${lines}" stroke-opacity="0.4"/>` +
    ring(215, 0.26, 0.2, 0.35) +
    ring(252, 0.42, -0.34, 0.25) +
    ring(182, 0.5, 0.7, 0.3) +
    `</g>`
  )
}

const horizon = () => {
  const rand = generator(0x1d872b41)
  const HY = 500 - 170
  const FH = 72000
  const FOCAL = 900
  let floor = ''
  // Lines across: where world rows meet the floor.
  for (let z = 40; z < 2600; z += 40) {
    const y = HY + FH / z
    if (y > 1000) continue
    const major = z % 200 === 0
    floor += `<path d="M0 ${n(y)}H1600" stroke-opacity="${n((major ? 0.5 : 0.28) * Math.exp(-z / 2600))}"/>`
  }
  // Lanes: from the vanishing point out to the bottom edge.
  let lanes = ''
  for (let i = -60; i <= 60; i++) {
    const wx = i * 40
    const zBottom = FH / 500
    const xBottom = 800 + (wx * FOCAL) / zBottom
    lanes += `M800 ${HY}L${n(xBottom)} 1000`
  }
  const defs = `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#010409"/><stop offset="55%" stop-color="#080a20"/><stop offset="86%" stop-color="#1c1340"/><stop offset="100%" stop-color="#08242d"/></linearGradient>
<linearGradient id="floorFade" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#011014" stop-opacity="1"/><stop offset="40%" stop-color="#011014" stop-opacity="0.4"/><stop offset="100%" stop-color="#011014" stop-opacity="0"/></linearGradient>
<clipPath id="above"><rect width="1600" height="${HY}"/></clipPath>
<linearGradient id="hline" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#2de2f0" stop-opacity="0.2"/><stop offset="50%" stop-color="#b8f9ff"/><stop offset="100%" stop-color="#2de2f0" stop-opacity="0.2"/></linearGradient>`
  const body =
    `<rect width="1600" height="${HY}" fill="url(#sky)"/>${stars(rand, 70, HY - 20)}` +
    `<rect y="${HY}" width="1600" height="${1000 - HY}" fill="#03141b"/>` +
    `<g fill="none" stroke="#2de2f0" stroke-width="0.6">${floor}<path d="${lanes}" stroke-opacity="0.22"/></g>` +
    `<rect y="${HY}" width="1600" height="160" fill="url(#floorFade)"/>` +
    globe(HY) +
    `<rect y="${HY - 0.6}" width="1600" height="1.2" fill="url(#hline)"/>`
  return svg(defs, body)
}

// ── Margins: the solar system edge-on and wide, the sun near the top ─────────
const margins = () => {
  const rand = generator(0x4f1bbcdc)
  const CX = 800
  const CY = 200
  const HS = 1.85
  const TILT = 0.12
  const planets = [
    [62, 2.6, 0.5, '#a8a199'],
    [92, 4.2, 2.1, '#f5d48f'],
    [124, 4.6, 4, '#4d99ff'],
    [158, 3.4, 5.3, '#f57340'],
    [234, 10.5, 1, '#e6bd8a'],
    [298, 8.5, 2.7, '#f2d999'],
    [356, 6.2, 4.4, '#8fe6f2'],
    [408, 6, 0.2, '#5280ff'],
  ] as const
  let orbits = ''
  let dots = ''
  for (const [R] of planets) {
    orbits += `<ellipse cx="${CX}" cy="${CY}" rx="${R}" ry="${n(R * TILT)}"/>`
    const cells = Math.floor(R / 3.2)
    for (let i = 0; i < cells; i += 2) {
      const a = ((i + 0.5) / cells) * TAU
      for (const rr of [R - 2.2, R + 2.2]) dots += `M${n(CX + Math.cos(a) * rr)} ${n(CY - Math.sin(a) * rr * TILT)}h0`
    }
  }
  let bodies = ''
  for (const [R, pr, a, color] of planets) {
    bodies += `<circle cx="${n(CX + Math.cos(a) * R)}" cy="${n(CY - Math.sin(a) * R * TILT)}" r="${pr}" fill="${color}"/>`
  }
  const defs = `<radialGradient id="corona" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffc766" stop-opacity="0.75"/><stop offset="25%" stop-color="#ffc766" stop-opacity="0.25"/><stop offset="100%" stop-color="#ffc766" stop-opacity="0"/></radialGradient>`
  const body =
    GROUND + stars(rand, 60, 1000) +
    `<g transform="translate(${CX} ${CY}) scale(${HS}) translate(${-CX} ${-CY})">` +
    `<g fill="none" stroke="#2ad8ee" stroke-width="0.5" stroke-opacity="0.3">${orbits}</g>` +
    `<path d="${dots}" stroke="#2ad8ee" stroke-width="1.3" stroke-linecap="round" stroke-opacity="0.45"/>` +
    `<circle cx="${CX}" cy="${CY}" r="150" fill="url(#corona)"/><circle cx="${CX}" cy="${CY}" r="24" fill="#ffe2a0"/>${bodies}</g>`
  return svg(defs, body)
}

// ── Planet: a giant limb across the top, a tilted ring, a moon ───────────────
const planet = () => {
  const rand = generator(0x7a3c19e5)
  const RP = 950
  const PX = 800 - 120
  const PY = 500 - (250 + RP)
  const defs = `<radialGradient id="world" cx="${PX + 380}" cy="${PY + 700}" r="${RP * 1.1}" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#7fb8c4"/><stop offset="45%" stop-color="#1d4c5a"/><stop offset="100%" stop-color="#04121a"/></radialGradient>
<radialGradient id="moon" cx="65%" cy="70%" r="70%"><stop offset="0%" stop-color="#a6b4ba"/><stop offset="100%" stop-color="#0a161c"/></radialGradient>`
  const body =
    GROUND + stars(rand, 80, 1000) +
    `<g transform="rotate(${n((-0.35 * 180) / Math.PI)} ${PX} ${PY})"><ellipse cx="${PX}" cy="${PY}" rx="${n(2 * RP)}" ry="${n(2 * RP * 0.22)}" fill="none" stroke="#9ecbd6" stroke-opacity="0.35" stroke-width="${n(0.55 * RP * 0.22)}"/></g>` +
    `<circle cx="${PX}" cy="${PY}" r="${RP + 14}" fill="none" stroke="#2de2f0" stroke-opacity="0.25" stroke-width="28"/>` +
    `<circle cx="${PX}" cy="${PY}" r="${RP}" fill="url(#world)"/>` +
    `<circle cx="${PX}" cy="${PY}" r="${RP}" fill="none" stroke="#9ff8ff" stroke-width="2.5"/>` +
    `<circle cx="500" cy="183" r="34" fill="url(#moon)"/>`
  return svg(defs, body)
}

// ── Corner: the compact hologram in the lower right ──────────────────────────
const corner = () => {
  const TILT = 0.34
  const RS = 105
  // In a nested field pinned to the lower right, so it stays in the corner as the window changes.
  const CX = 1600 - 250
  const CY = 1000 - 330
  const U = 0.6
  const e = (R: number, h: number, attrs: string) => `<ellipse cx="0" cy="${n(-h)}" rx="${R}" ry="${n(R * TILT)}" ${attrs}/>`
  let lat = ''
  for (let i = -4; i <= 4; i++) {
    const y1 = i / 4.5
    const rx = RS * Math.sqrt(1 - y1 * y1)
    lat += `<ellipse cx="0" cy="${n(-y1 * RS * Math.cos(0.38))}" rx="${n(rx)}" ry="${n(rx * Math.sin(0.38))}"/>`
  }
  for (let i = 0; i < 9; i++) lat += `<ellipse cx="0" cy="0" rx="${n(Math.abs(Math.cos((i / 18) * TAU)) * RS)}" ry="${RS}"/>`
  const defs = `<radialGradient id="heart" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#ffffff"/><stop offset="25%" stop-color="#b8f9ff"/><stop offset="100%" stop-color="#2de2f0" stop-opacity="0"/></radialGradient>
<linearGradient id="beam" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#2de2f0" stop-opacity="0"/><stop offset="50%" stop-color="#9ff8ff" stop-opacity="0.3"/><stop offset="100%" stop-color="#2de2f0" stop-opacity="0"/></linearGradient>`
  const holo =
    `<g transform="translate(${CX} ${CY}) scale(${U})">` +
    `<path d="M-28 150L-52 -150H52L28 150Z" fill="url(#beam)"/>` +
    `<g fill="none" stroke="#2de2f0">${e(178, -150, 'stroke-width="1.4"')}${e(130, -150, 'stroke-opacity="0.6"')}${e(272, 0, 'stroke-opacity="0.6"')}${e(218, 0, 'stroke-width="1.8" stroke-dasharray="22 12"')}${e(180, 0, 'stroke="#b8f9ff" stroke-width="11" stroke-dasharray="9 3 4 3 14 4 2 3" stroke-opacity="0.4"')}${e(150, 0, 'stroke-width="1.2"')}</g>` +
    `<circle r="${RS}" fill="#03141b" fill-opacity="0.5"/><g fill="none" stroke="#2de2f0" stroke-opacity="0.6">${lat}</g><circle r="${RS}" fill="none" stroke="#b8f9ff" stroke-width="1.4"/>` +
    `<circle r="60" fill="url(#heart)"/>` +
    `<g fill="none" stroke="#ff9a2b" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 34">${e(330, 0, '')}</g></g>`
  const body = GROUND + `<svg x="0" y="0" width="100%" height="100%" viewBox="0 0 1600 1000" preserveAspectRatio="xMaxYMax meet">${holo}</svg>`
  return svg(defs, body)
}

// ── Constellation: nodes on a jittered lattice, linked to their neighbours ───
const constellation = () => {
  const rand = generator(0x2b992ddf)
  const CELL = 150
  const cols = Math.ceil(1600 / CELL) + 1
  const rows = Math.ceil(1000 / CELL) + 1
  const nodes: ([number, number, boolean, boolean] | null)[][] = []
  for (let i = 0; i < cols; i++) {
    nodes.push([])
    for (let j = 0; j < rows; j++) {
      const there = rand() > 0.22
      nodes[i]!.push(there ? [(i + 0.2 + 0.6 * rand()) * CELL, (j + 0.2 + 0.6 * rand()) * CELL, rand() > 0.86, true] : null)
    }
  }
  let links = ''
  let dots = ''
  let hubs = ''
  const linkTo = (a: [number, number, boolean, boolean] | null | undefined, b: [number, number, boolean, boolean] | null | undefined, keep: number) => {
    if (a && b && rand() < keep) links += `M${n(a[0])} ${n(a[1])}L${n(b[0])} ${n(b[1])}`
  }
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      const a = nodes[i]![j]
      linkTo(a, nodes[i + 1]?.[j], 0.7)
      linkTo(a, nodes[i]![j + 1], 0.7)
      linkTo(a, nodes[i + 1]?.[j + 1], 0.22)
      if (a) {
        dots += `<circle cx="${n(a[0])}" cy="${n(a[1])}" r="2.2"/>`
        if (a[2]) hubs += `<circle cx="${n(a[0])}" cy="${n(a[1])}" r="9"/>`
      }
    }
  }
  const body =
    GROUND +
    `<path d="${links}" fill="none" stroke="#2de2f0" stroke-opacity="0.35" stroke-width="0.9"/>` +
    `<g fill="none" stroke="#2de2f0" stroke-width="1.2">${hubs}</g><g fill="#bff4ff">${dots}</g>`
  return svg('', body)
}

export const STILLS = {
  horizon: horizon(),
  margins: margins(),
  planet: planet(),
  corner: corner(),
  constellation: constellation(),
}
