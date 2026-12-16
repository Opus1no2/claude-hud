// SYS.HUD // HORIZON: the dashboard grid laid down as a floor running to a glowing horizon.
// The floor scrolls slowly toward you; pulses of light run down some of its lanes, trailing light. Above the horizon
// is the still Svg (stills.ts): a dark sky and stars. Rising from the horizon, a holographic globe: a wireframe
// sphere turning slowly, its front lines bright and the ones around its back faint, its edge lit as the horizon is, and three
// tilted orbit rings whose far halves pass behind it, each with a light running round it.
// Only the pulses are worked out per pixel each frame. What never moves (the lanes, each lane's pulse seed, the
// halo's reflection) is drawn once into a texture, at the start and at each new size; what depends on height alone
// (the fog, the horizon's light) goes into a one-texel-wide strip, also drawn once. That keeps it at
// full sharpness on any GPU. The scrolling row lines are worked out per pixel, so they stay steady as they move.
// The scene sits back: its lines are faint, and fainter still in the column where the conversation is.
// `busy` (0 to 1, set while Claude works): the horizon and the globe burn brighter and more lanes carry pulses.
import {
  abs, atan, buffer, clamp, composer, cos, dx, dy, exp, floor, fract, fwidth, int, length, max, mix, PI, sin, smoothstep,
  picture, scene, shader, size, sqrt, step, time, unsigned, values, vec2, vec3, vec4,
} from 'claude-code/shader'

const knobs = values({ busy: [0, 1], pane: [0, 1] })
const VW = 1600
const VH = 1000
const HY = 170
const FH = 72000
const FOCAL = 900
const CELL = 40
const CYAN = vec3(0.16, 0.86, 0.95)
const ICE = vec3(0.72, 0.96, 1)
const AMBER = vec3(1, 0.58, 0.16)
// The shooting stars' colour: the ice of the globe's lights, lifted most of the way to white.
const STAR = vec3(0.88, 0.99, 1)
const FLOOR = vec3(0.012, 0.055, 0.07)
// The HUD panel's near-black (#01060a): the scene fades to it right of the chat while the panel is open.
const PANE_BG = vec3(0.004, 0.024, 0.039)
// The atmosphere's colour: a violet haze that hangs just above the horizon, under the cyan line.
const VIOLET = vec3(0.55, 0.34, 1)
// The sky the still paints (stills.ts, #sky): its gradient's stops, from the horizon up, and where each sits as a
// fraction of the way from the horizon to the top of the window. Teal at the horizon, a purple band just above it,
// deep indigo, then near-black.
const SKY_LOW = vec3(0.031, 0.141, 0.176)
const SKY_PURPLE = vec3(0.11, 0.075, 0.25)
const SKY_INDIGO = vec3(0.031, 0.039, 0.125)
const SKY_TOP = vec3(0.004, 0.016, 0.035)
const AT_PURPLE = 0.14
const AT_INDIGO = 0.45

// The globe, in field units: its centre a little above the horizon, so more than half of it shows.
const GLOBE_Y = HY + 40
const GLOBE_R = 150
// Its axis stands upright: the camera is at the horizon's height, so it sees the globe level, its latitudes as
// straight lines. (A tilt here would look down on it, at odds with the floor's perspective.) And how fast it turns,
// in radians a second.
const GLOBE_TILT = 0
const GLOBE_SPIN = 0.045
// The rings: radius, flattening (minor over major axis), screen angle, and the lap time of the light on each.
const RING_A = [215, 0.26, 0.2, 38] as const
const RING_B = [252, 0.42, -0.34, -61] as const
// An inner ring, tilted steeply so it cuts across the globe's face.
const RING_C = [182, 0.5, 0.7, 27] as const
// The dots: field units between them along a ring, and a dot's radius in texels.
const DOT_GAP = 7
const DOT_R = 1.0
// The still draws the same globe without lines turning; inside this radius the shader draws the sky itself.
// It hands over from the still to the shader's own sky across a wide band, so no edge shows where they meet.
const HANDOVER_IN = GLOBE_R + 2
const HANDOVER_OUT = GLOBE_R + 60
// The globe's edge is lit as the horizon is: a thin bright line and a wide soft glow either side of it.
const RIM_LINE = 0.9
const RIM_SOFT = 36

const hash = (x: number, y: number) => {
  let a = int(int(x) * 0x2f6b4a9d + 0x51a3)
  const b = int((int(y) * 0x6d1c85e3) ^ (a >>> 9))
  a = int((a ^ (b << 5)) * 0x19e4b7a5)
  a = int(a ^ (a >>> 14))
  return unsigned(int(a ^ (a >>> 13))) / 4294967296
}
// A grid line on val (whole numbers are lines), given val's change across one pixel: a pixel wide, and faded out
// where lines crowd closer than about four pixels.
const gridLine = (val: number, w: number) =>
  max(1 - (0.5 - abs(fract(val) - 0.5)) / max(w, 0.0001), 0) * max(1 - (w - 0.12) * 8, 0)

// What changes smoothly with height alone, one texel a row: the fog and the horizon's light. It holds no lines: a line
// kept in a strip whose texels don't fall on the screen's pixel rows pulses as it scrolls between them.
const rowsCol = buffer({ size: [1, 2048], filter: 'linear', once: true }, p => {
  const s = max(size.x / VW, size.y / VH)
  const vy = ((p.uv.y - 0.5) * size.y) / s
  const below = HY - vy
  const z = FH / max(below, 0.5)
  const fog = exp(-z / 2600) * step(0, below)
  const hz = abs(vy - HY)
  // The violet haze: above the horizon only, rising from just clear of the line and thinning upward.
  const up = max(vy - HY, 0)
  const haze = (1 - exp(-up / 5)) * exp(-up / 60) * 0.22
  return vec4(fog, haze, exp(-hz / 0.9) * 0.6 + exp(-hz / 36) * 0.11, 1)
})

// ── The nebula: clouds of violet and cyan light mingled in the atmosphere above the horizon ──
// Drawn once into a texture that tiles both ways, then read twice a frame at different scales drifting opposite
// ways: one read gives where the cloud is thick, the other which colour it takes, so the colours slide through
// each other slowly. The texture spans NEB_W by NEB_H field units.
const NEB_W = 1600
const NEB_H = 400
// The coarsest octave's lattice cells across and down the texture: wider than tall, so the clouds lie in wisps.
const NEB_PX = 6
const NEB_PY = 3
const MAGENTA = vec3(1, 0.3, 0.82)

// A lattice index wrapped into 0..period, so the noise repeats across the texture's edge.
const wrapTo = (i: number, period: number) => i - floor(i / period) * period
// Smooth value noise on a lattice that repeats every px by py cells.
const cellNoise = (x: number, y: number, px: number, py: number, seed: number) => {
  const ix = floor(x)
  const iy = floor(y)
  const fx = fract(x)
  const fy = fract(y)
  const ux = fx * fx * (3 - 2 * fx)
  const uy = fy * fy * (3 - 2 * fy)
  const x0 = wrapTo(ix, px)
  const x1 = wrapTo(ix + 1, px)
  const y0 = wrapTo(iy, py) + seed
  const y1 = wrapTo(iy + 1, py) + seed
  return mix(mix(hash(x0, y0), hash(x1, y0), ux), mix(hash(x0, y1), hash(x1, y1), ux), uy)
}
// Five octaves of it over the texture's 0..1, each half the size and half the weight of the last.
const fbm = (u: number, v: number, seed: number) =>
  (cellNoise(u * NEB_PX, v * NEB_PY, NEB_PX, NEB_PY, seed) * 0.5 +
    cellNoise(u * NEB_PX * 2, v * NEB_PY * 2, NEB_PX * 2, NEB_PY * 2, seed + 100) * 0.25 +
    cellNoise(u * NEB_PX * 4, v * NEB_PY * 4, NEB_PX * 4, NEB_PY * 4, seed + 200) * 0.125 +
    cellNoise(u * NEB_PX * 8, v * NEB_PY * 8, NEB_PX * 8, NEB_PY * 8, seed + 300) * 0.0625 +
    cellNoise(u * NEB_PX * 16, v * NEB_PY * 16, NEB_PX * 16, NEB_PY * 16, seed + 400) * 0.03125) / 0.96875

// Lanes: the cloud's thickness, the colour field, and the warp (kept for a later touch). The thickness is noise
// read through a warp made of more noise, which curls it into the billows and filaments of a nebula.
const nebulaTex = buffer({ once: true, filter: 'linear', wrap: 'repeat', size: [1024, 256] }, p => {
  const qx = fbm(p.uv.x, p.uv.y, 1000)
  const qy = fbm(p.uv.x, p.uv.y, 2000)
  const wu = p.uv.x + (qx - 0.5) * 0.4
  const wv = p.uv.y + (qy - 0.5) * 0.4
  const thick = fbm(wu, wv, 3000)
  const hue = fbm(p.uv.x + (qy - 0.5) * 0.6, wv, 4000)
  return vec4(thick, hue, qx, 1)
})

// What never moves, drawn at the start and at each new size: the lanes (minor, major, fogged), each lane's pulse seed,
// and the halo's reflection.
const lanesTex = buffer({ once: true, filter: 'nearest' }, p => {
  const s = max(size.x / VW, size.y / VH)
  const v = vec2((p.point - size * 0.5) / s)
  const below = HY - v.y
  const z = FH / max(below, 0.5)
  const lanes = (v.x * z) / (FOCAL * CELL)
  const wl = fwidth(lanes)
  const ground = step(0, below)
  const fog = exp(-z / 2600) * ground
  return vec4(
    gridLine(lanes, wl) * fog,
    gridLine(lanes / 5, wl / 5) * fog,
    hash(floor(lanes + 0.5), 7),
    exp(-length(vec2(v.x, below * 3.2)) / 180) * ground,
  )
})

// Where a pixel lands on one side of the sphere (z, its depth: + front, - back), in globe units: its latitude and
// its longitude before the spin, both in eighths of a half turn, so whole numbers fall on the wireframe's lines.
const globeAt = (x: number, y: number, z: number) => {
  // Tip the sphere toward the camera, then read latitude and longitude off it.
  const gy = y * cos(GLOBE_TILT) + z * sin(GLOBE_TILT)
  const gz = z * cos(GLOBE_TILT) - y * sin(GLOBE_TILT)
  return vec2(atan(gy, length(vec2(x, gz))) / (PI / 8), atan(x, gz) / (PI / 8))
}

// One orbit ring's shape, traced as a row of small round dots evenly spaced along its path, and where along it a
// pixel sits, 0 to 1 from its right end (the half from 0 to 0.5 is the far one). Sizes are in this texture's
// texels, about a screen pixel each, so the dots stay round where the ring is flattened.
const ringAt = (d: vec2, r: readonly [number, number, number, number]) => {
  const c = cos(r[2])
  const sn = sin(r[2])
  const x = d.x * c + d.y * sn
  const y = (d.y * c - d.x * sn) / r[1]
  const along = fract(atan(y, x) / (2 * PI))
  // The nearest dot's centre on the ring, spaced evenly around the circle the ellipse is a tilted view of (so
  // they bunch toward the ends, as a real ring's would), and the plain distance to it: a dot measured any other
  // way, across lines that meet the ring aslant, comes out an ellipse.
  const count = floor((2 * PI * r[0]) / DOT_GAP)
  const theta = ((floor(along * count) + 0.5) / count) * 2 * PI
  const off = vec2(x - r[0] * cos(theta), (y - r[0] * sin(theta)) * r[1])
  const dist = length(off)
  // In texels, so a dot is the same few pixels across at any window size.
  return vec2(1 - smoothstep(DOT_R, DOT_R + 0.7, dist / rate(dist)), along)
}

// How fast a value changes per texel, in whatever direction it changes fastest.
const rate = (v: number) => max(length(vec2(dx(v), dy(v))), 0.0001)

// The light running round a ring: a bright head with a tail behind it, one lap every r[3] seconds.
const ringLight = (along: number, r: readonly [number, number, number, number], t: number) => {
  const lap = fract(along - t / r[3])
  return exp(-lap * 9) * step(0, r[3]) + exp(-(1 - lap) * 9) * step(r[3], 0)
}

// Where the field point under a pixel sits relative to the globe's centre.
const fromGlobe = (point: vec2) => {
  const s = max(size.x / VW, size.y / VH)
  return vec2(vec2(point - size * 0.5) / s - vec2(0, GLOBE_Y))
}

// The boxes, in field units around the globe's centre, that the two textures below cover: just the globe, and
// just the rings. A texture the size of the window would cost the picture its sharpness in memory alone.
const GLOBE_BOX = vec2(GLOBE_R * 2 + 12, GLOBE_R * 2 + 12)
const RING_BOX = vec2(524, 280)
// The box the globe and its rings are drawn into each frame, wide enough for the rings and tall enough for the globe.
const HALO_BOX = vec2(524, GLOBE_R * 2 + 20)

// The sphere's coordinates, front and back, drawn once: they never move, the spin is added as the picture reads them.
const globeTex = buffer({ once: true, filter: 'linear', float: 16, size: [512, 512] }, p => {
  const d = vec2(vec2(p.uv - 0.5) * GLOBE_BOX)
  const nx = d.x / GLOBE_R
  const ny = d.y / GLOBE_R
  const nz = sqrt(max(1 - nx * nx - ny * ny, 0))
  const f = globeAt(nx, ny, nz)
  const b = globeAt(nx, ny, nz * -1)
  return vec4(f.x, f.y, b.x, b.y)
})

// The two rings' shapes, which never move: only the lights on them do.
const ringTex = buffer({ once: true, filter: 'linear', size: [1024, 560] }, p => {
  const d = vec2(vec2(p.uv - 0.5) * RING_BOX)
  const a = ringAt(d, RING_A)
  const b = ringAt(d, RING_B)
  return vec4(a.x, a.y, b.x, b.y)
})

// The third ring has a texture of its own: the first one's four lanes hold the other two.
const ringTexC = buffer({ once: true, filter: 'linear', size: [1024, 560] }, p => {
  const c = ringAt(vec2(vec2(p.uv - 0.5) * RING_BOX), RING_C)
  return vec4(c.x, c.y, 0, 1)
})

// The globe and its rings, drawn each frame into a texture the size of their own box (about a fifth of the
// window's pixels), so the picture pays one read for them. Lanes: cyan light, white light.
const haloTex = buffer({ filter: 'linear', size: [1024, 640], float: 16 }, p => {
  const d = vec2(vec2(p.uv - 0.5) * HALO_BOX)
  const busy = knobs.busy
  const gr = length(d)
  const inside = 1 - step(GLOBE_R, gr)
  const G = globeTex.sample(vec2(d / GLOBE_BOX + 0.5))
  const spin = (time * GLOBE_SPIN) / (PI / 8)
  const front = max(gridLine(G.x, fwidth(G.x)), gridLine(G.y + spin, fwidth(G.y)) * 0.8) * inside
  const back = max(gridLine(G.z, fwidth(G.z)), gridLine(G.w + spin, fwidth(G.w)) * 0.8) * inside
  const inRings = step(abs(d.x), RING_BOX.x * 0.5) * step(abs(d.y), RING_BOX.y * 0.5)
  const Rg = vec4(ringTex.sample(vec2(d / RING_BOX + 0.5)) * inRings)
  const Rc = vec4(ringTexC.sample(vec2(d / RING_BOX + 0.5)) * inRings)
  const lightA = Rg.x * ringLight(Rg.y, RING_A, time)
  const lightB = Rg.z * ringLight(Rg.w, RING_B, time)
  const lightC = Rc.x * ringLight(Rc.y, RING_C, time)
  // A ring's far half passes behind the globe, and shows only faintly through it.
  const hideA = 1 - step(Rg.y, 0.5) * inside * 0.8
  const hideB = 1 - step(Rg.w, 0.5) * inside * 0.8
  const hideC = 1 - step(Rc.y, 0.5) * inside * 0.8
  const cyan =
    (front * 0.42 + back * 0.12 +
      (Rg.x * 0.6 + lightA * 0.9) * hideA + (Rg.z * 0.45 + lightB * 0.8) * hideB +
      (Rc.x * 0.5 + lightC * 0.8) * hideC) * (1 + 0.5 * busy)
  const white = (lightA * hideA + lightB * hideB + lightC * hideC) * 0.5 * (1 + 0.5 * busy)
  return vec4(cyan, white, 0, 1)
})

// A shooting star's head, lit as seen from the pixel at (vx, vy) in field units: the point where lane `lane` sits
// at depth headZ, a bright core with a soft halo, both larger as it comes nearer and fogged with distance like
// the lane. HEAD_GLOW sets how strongly it shows: start subtle.
const HEAD_GLOW = 0.85
const starHead = (lane: number, headZ: number, vx: number, vy: number) => {
  const hz = max(headZ, 1)
  const d = length(vec2(vx - (lane * FOCAL * CELL) / hz, vy - (HY - FH / hz)))
  const rc = 0.8 + 350 / hz
  return (exp((d * d) / (rc * rc) * -1) + exp((d / (rc * 4)) * -1) * 0.25) * exp(hz / -2600)
}

// A head's colour: its trail's, halfway to white, as the hottest part of the star.
const headCol = (pick: number) => vec3(mix(mix(STAR, AMBER, step(0.975, pick)), vec3(1), 0.5))

const floorScene = picture(p => {
  const s = max(size.x / VW, size.y / VH)
  const vy = (p.point.y - size.y * 0.5) / s
  const busy = knobs.busy
  const below = HY - vy
  const ground = step(0, below)
  const z = FH / max(below, 0.5)
  const L = lanesTex.at(p.cell)
  const R = rowsCol.sample(vec2(0.5, p.uv.y))
  // The scrolling rows, measured against this pixel itself so each stays one pixel wide and steady as it moves.
  const rows = (z + time * 18) / CELL
  const wr = fwidth(rows)
  const rowMinor = gridLine(rows, wr) * R.r
  const rowMajor = gridLine(rows / 5, wr / 5) * R.r
  // The reading column: where the conversation sits, between the message box's edges (the middle 40% until the
  // app reports them). The floor's lines and pulses fade there, so the scene stays behind the words.
  const known = step(0.02, composer.z - composer.x)
  const left = mix(0.3, composer.x, known)
  const right = mix(0.7, composer.z, known)
  const out = max(max(left - p.uv.x, p.uv.x - right), 0)
  const reading = 1 - smoothstep(0, 0.09, out)
  const floorDim = mix(1, 0.3, reading)
  let glow = vec3(CYAN * (max(L.r, rowMinor) * 0.14 + max(L.g, rowMajor) * 0.27) * floorDim)
  // The shooting stars: pulses running down the lanes toward you, trailing light. Two streams, each lane on its
  // own phase; on every run a fresh roll picks whether that lane lights this time, so the pulses turn up on new
  // lanes all over the floor instead of the same few. A few of them run amber.
  // The lane nearest this pixel and its seed, worked out here (the same hash lanesTex stores) so a star's head can
  // glow off its lane's line onto the floor around it.
  const vx = (p.point.x - size.x * 0.5) / s
  const lane = floor((vx * z) / (FOCAL * CELL) + 0.5)
  const lh = hash(lane, 7)
  const laneId = floor(lh * 255)
  const odds = 0.92 - 0.08 * busy
  const phaseA = time * 0.05 + lh * 7
  const phaseB = time * 0.068 + lh * 13 + 0.5
  const pickA = hash(laneId, floor(phaseA) + 11)
  const pickB = hash(laneId + 512, floor(phaseB) + 29)
  const headA = 3400 * (1 - fract(phaseA))
  const headB = 3400 * (1 - fract(phaseB))
  // Each fades out over the last stretch of its run, so a lane going dark for the next roll doesn't pop.
  const tailA = step(odds, pickA) * step(headA, z) * exp(-(z - headA) / 160) * (1 - smoothstep(0.9, 1, fract(phaseA)))
  const tailB = step(odds, pickB) * step(headB, z) * exp(-(z - headB) / 130) * (1 - smoothstep(0.9, 1, fract(phaseB)))
  const starA = vec3(mix(STAR, AMBER, step(0.975, pickA)) * tailA)
  const starB = vec3(mix(STAR, AMBER, step(0.975, pickB)) * tailB)
  glow = vec3(glow + (starA + starB) * L.r * 1.35 * floorDim)
  // Each star's head: the light the trail streams from, a small bright point leading it, with a soft glow round it.
  const liveA = step(odds, pickA) * (1 - smoothstep(0.9, 1, fract(phaseA)))
  const liveB = step(odds, pickB) * (1 - smoothstep(0.9, 1, fract(phaseB)))
  const lightA = starHead(lane, headA, vx, vy) * liveA
  const lightB = starHead(lane, headB, vx, vy) * liveB
  glow = vec3(glow + (headCol(pickA) * lightA + headCol(pickB) * lightB) * HEAD_GLOW * ground * floorDim)
  glow = vec3(glow + CYAN * (R.b * 0.75 * (1 + 0.6 * busy) + L.a * 0.08 * (1 + busy)))
  glow = vec3(glow + VIOLET * R.g * 0.7 * (1 + 0.5 * busy))
  // ── The nebula, mingling violet, cyan and a little magenta above the horizon ──
  const up = max(vy - HY, 0)
  const nu = (p.point.x - size.x * 0.5) / s / NEB_W
  const nv = up / NEB_H
  const N1 = nebulaTex.sample(vec2(nu + time * 0.0025, nv))
  const N2 = nebulaTex.sample(vec2(nu * 0.8 - time * 0.0018 + 0.37, nv * 0.9 + 0.21))
  const cloud = smoothstep(0.36, 0.78, N1.r)
  const tint = vec3(mix(VIOLET, CYAN, smoothstep(0.32, 0.68, N2.g)))
  const nebCol = vec3(mix(tint, MAGENTA, smoothstep(0.6, 0.85, N2.r) * cloud * 0.35))
  // It rises clear of the horizon line, is thickest a little above it and thins out going up.
  const veil = (1 - exp(-up / 5)) * exp(-up / 120) * (1 - ground)
  glow = vec3(glow + nebCol * cloud * veil * 0.24 * (1 + 0.5 * busy) * mix(1, 0.6, reading))
  // ── The globe and its rings, from their own texture ─────────────────────
  const d = fromGlobe(p.point)
  const gr = length(d)
  const inHalo = step(abs(d.x), HALO_BOX.x * 0.5) * step(abs(d.y), HALO_BOX.y * 0.5)
  const H = haloTex.sample(vec2(d / HALO_BOX + 0.5))
  const globeDim = mix(1, 0.75, reading) * (1 - ground) * inHalo
  glow = vec3(glow + (CYAN * H.r + ICE * H.g) * globeDim)
  // The globe's edge, lit with the horizon's own light: the same thin line and soft glow, the same strength.
  const edge = abs(gr - GLOBE_R)
  const rim = (exp(-edge / RIM_LINE) * 0.6 + exp(-edge / RIM_SOFT) * 0.14) * 0.75 * (1 + 0.6 * busy)
  glow = vec3(glow + CYAN * rim * (1 - ground))

  // The sky and stars from the still, a little quieter behind the words; inside the globe the still's own globe
  // gives way to the sky, so its lines don't sit under the turning ones.
  const t = clamp((vy - HY) / (500 - HY), 0, 1)
  const skyAt = vec3(mix(
    mix(mix(SKY_LOW, SKY_PURPLE, clamp(t / AT_PURPLE, 0, 1)), SKY_INDIGO, clamp((t - AT_PURPLE) / (AT_INDIGO - AT_PURPLE), 0, 1)),
    SKY_TOP, clamp((t - AT_INDIGO) / (1 - AT_INDIGO), 0, 1),
  ))
  const still = vec3(mix(vec3(scene.sample(p.uv).rgb), skyAt, 1 - smoothstep(HANDOVER_IN, HANDOVER_OUT, gr)))
  const base = vec3(mix(still * mix(1, 0.7, reading), FLOOR, ground))
  const light = vec3(vec3(1) - exp(vec3(glow * -1.2)))
  // `pane` (set while the HUD panel is open): right of the conversation the scene fades to the panel's near-black,
  // so the app's see-through frame round the panel shows near-black, not the scene. The fade starts just past the
  // message box's right edge, the nearest edge the shader knows to the panel's.
  const shade = knobs.pane * smoothstep(right + 0.012, right + 0.045, p.uv.x)
  const lit = vec3(base + light * (vec3(1) - base))
  return vec4(vec3(mix(lit, PANE_BG, shade * 0.97)), 1)
})

export default shader({ fps: 30, passes: [lanesTex, rowsCol, nebulaTex,globeTex, ringTex, ringTexC, haloTex, floorScene] })
