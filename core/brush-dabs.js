import { check, number } from './surface.js'
import { parseHex, hslToRgb, hueOf } from './colors.js'
import { clamp01 } from './blend.js'
import { brushPoint, brushSettings } from './brush-settings.js'

const deg = Math.PI / 180
const mix = (a, b, t) => a + (b - a) * t
const lerp = (a, b, t) => a.map((v, i) => mix(v, b[i], t))
export function brushSymmetry(doc, b) {
  const [cx, cy] = b.center || [doc.width / 2, doc.height / 2]
  const matrices = []
  function add(turn, reflect = false) {
    const a = turn * deg,
      c = Math.cos(a),
      s = Math.sin(a),
      k = reflect ? -1 : 1
    matrices.push({
      a: c,
      b: s,
      c: -s * k,
      d: c * k,
      x: cx - c * cx + s * k * cy,
      y: cy - s * cx - c * k * cy,
      turn: a,
      reflect,
    })
  }
  add(0)
  const k = b.symmetry,
    theta = b.axisAngle * 2
  if (k === 'horizontal' || k === 'dual') add(theta, true)
  if (k === 'vertical' || k === 'dual') add(theta + 180, true)
  if (k === 'diagonal') add(theta + 90, true)
  if (k === 'opposite' || k === 'dual') add(180)
  if (k === 'radial' || k === 'mandala') {
    for (let i = 0; i < b.segments; i++) {
      const a = (i * 360) / b.segments
      if (i) add(a)
      if (k === 'mandala') add(a + theta, true)
    }
  }
  return matrices
}
function colorDynamics(b, fg, rand) {
  const ink = parseHex(fg),
    bg = parseHex(b.background)
  const plain = [ink.r, ink.g, ink.b]
  if (!b.colorJitter && !b.hueJitter && !b.saturationJitter && !b.brightnessJitter) return () => plain
  let first
  return () => {
    if (!b.perTip && first) return first
    const t = b.colorJitter * rand()
    const r = mix(ink.r, bg.r, t) / 255,
      g = mix(ink.g, bg.g, t) / 255,
      z = mix(ink.b, bg.b, t) / 255
    const hi = Math.max(r, g, z),
      lo = Math.min(r, g, z),
      l = (lo + hi) / 2
    const sat = hi === lo ? 0 : (hi - lo) / (1 - Math.abs(2 * l - 1))
    const col = hslToRgb(
      [],
      hueOf(r, g, z) + (rand() - 0.5) * b.hueJitter,
      clamp01(sat + (rand() * 2 - 1) * b.saturationJitter),
      clamp01(l + (rand() * 2 - 1) * b.brightnessJitter),
    )
    first = col.map((v) => clamp01(v) * 255)
    return first
  }
}
// One path sampler for mouse, stylus, batch and mask strokes. Distance
// between dabs survives event boundaries, including coalesced pointer events.
export function dabStream(doc, o, emit) {
  const b = brushSettings(o.brush),
    size = number(o.size, 0.1, 4096)
  const transforms = brushSymmetry(doc, b)
  let seed = (b.seed ^ 0x6a09e667) >>> 0 || 1
  const random = () => {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    return (seed >>> 0) / 4294967296
  }
  const color = colorDynamics(b, o.color || '#000000', random)
  let steps = 0,
    dabs = 0,
    rest = 0,
    prev,
    last,
    initial,
    angle = 0,
    clock,
    ended = false
  const jitter = (v) => 1 - v * random()
  function stamp(p) {
    const pressure = p[2],
      fade = b.fade ? Math.max(0, 1 - steps / b.fade) : 1
    const pressureSize = b.pressureSize ? pressure : 1
    const diameter = size * mix(b.minSize, 1, pressureSize * fade) * jitter(b.sizeJitter)
    let dir = -b.angle * deg
    if (b.angleControl === 'direction') dir += angle
    if (b.angleControl === 'initial') dir += initial ?? angle
    if (b.angleControl === 'tilt') dir += Math.atan2(p[4], p[3])
    if (b.angleControl === 'twist') dir += p[5] * deg
    const tilt = b.tiltShape ? Math.max(0.06, Math.cos(Math.min(90, Math.hypot(p[3], p[4])) * deg)) : 1
    const count = Math.max(1, Math.round(b.count * jitter(b.countJitter)))
    const cs = Math.cos(angle),
      sn = Math.sin(angle)
    for (let i = 0; i < count; i++) {
      const sx = b.bothAxes ? diameter * b.scatter * (random() - 0.5) : 0,
        sy = diameter * b.scatter * (random() - 0.5)
      const x = p[0] + sx * cs - sy * sn,
        y = p[1] + sx * sn + sy * cs
      const opacity =
        b.opacity * jitter(b.opacityJitter) * (b.pressureOpacity ? mix(b.minOpacity, 1, pressure) : 1)
      const flow = b.flow * jitter(b.flowJitter) * (b.pressureFlow ? pressure : 1)
      const rot = dir + b.angleJitter * (random() - 0.5) * Math.PI * 2
      const shape = Math.max(0.01, b.roundness * tilt * jitter(b.roundnessJitter))
      const rgb = color()
      if (opacity * flow * diameter <= 0) continue
      for (const [index, m] of transforms.entries()) {
        check(++dabs <= 400000, '笔迹印记过多，请增加间距或分次绘制')
        emit({
          x: m.x + m.a * x + m.c * y,
          y: m.y + m.b * x + m.d * y,
          angle: m.turn + (m.reflect ? -rot : rot),
          reflect: m.reflect,
          opacity,
          flow,
          diameter,
          roundness: shape,
          index,
          step: steps,
          color: rgb,
        })
      }
    }
    steps++
    return Math.max(0.25, Math.max(1, diameter) * b.spacing)
  }
  function segment(end) {
    const dx = end[0] - prev[0],
      dy = end[1] - prev[1],
      len = Math.hypot(dx, dy)
    if (len > 1e-6) {
      angle = Math.atan2(dy, dx)
      initial ??= angle
    }
    // Extra stationary impressions at a fixed airbrush cadence.
    const dt = Math.min(60000, Math.max(0, end[6] - prev[6]))
    const speed = dt > 0 ? len / dt : Infinity
    if (!steps) {
      rest = stamp(prev)
      clock = prev[6]
    }
    let s = rest
    while (s <= len + 1e-8) {
      const p = lerp(prev, end, s / len)
      s += stamp(p)
      clock = p[6]
    }
    rest = s - len
    if (b.airbrush && dt && speed * 50 < rest) {
      clock = Math.max(prev[6] - 49, clock)
      for (; clock + 50 <= end[6]; ) {
        clock += 50
        stamp(lerp(prev, end, clamp01((clock - prev[6]) / dt)))
      }
    }
    prev = end
  }
  let n = 0
  function add(raw) {
    check(!ended && ++n <= 100000, '笔迹点数无效')
    const p = (last = brushPoint(raw))
    if (!prev) {
      prev = p
      if (!['initial', 'direction'].includes(b.angleControl)) {
        rest = stamp(p)
        clock = p[6]
      }
    } else {
      const radius = b.smoothing * Math.min(160, Math.max(1, size * 0.7 + 5))
      const dist = Math.hypot(p[0] - prev[0], p[1] - prev[1])
      if (radius > 0 && dist > 0) {
        if (dist > radius) segment(lerp(prev, p, 1 - radius / dist))
      } else segment(p)
    }
  }
  function finish() {
    check(prev && !ended, '笔迹点数无效')
    if (prev !== last) segment(last)
    if (!steps) stamp(prev)
    ended = true
  }
  return { b, add, finish }
}
