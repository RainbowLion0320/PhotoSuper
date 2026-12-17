import { rawColors, zoneNames } from './raw-options.js'
import { clamp01, smooth } from './raw-mask.js'
export const lumaWeights = {
  srgb: [0.212673, 0.715152, 0.072175],
  'display-p3': [0.228975, 0.691739, 0.079286],
  'adobe-rgb': [0.297361, 0.627355, 0.075284],
  prophoto: [0.28804, 0.711874, 0.000086],
  rec2020: [0.2627, 0.677998, 0.059302],
}
const srgb = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const transfer = {
  srgb: [srgb, linear],
  'display-p3': [srgb, linear],
  'adobe-rgb': [(v) => v ** (256 / 563), (v) => v ** (563 / 256)],
  prophoto: [(v) => (v < 1 / 512 ? 16 * v : v ** (1 / 1.8)), (v) => (v < 1 / 32 ? v / 16 : v ** 1.8)],
  rec2020: [
    (v) => (v < 0.0181 ? 4.5 * v : 1.0993 * v ** 0.45 - 0.0993),
    (v) => (v < 0.08145 ? v / 4.5 : ((v + 0.0993) / 1.0993) ** (1 / 0.45)),
  ],
}
function table(fn, size = 16384) {
  const a = new Float64Array(size + 1)
  for (let i = 0; i <= size; i++) a[i] = fn(i / size)
  function lookup(v) {
    if (v < 0) return -lookup(-v)
    if (v >= 1) return fn(v)
    const k = v * size,
      i = k | 0
    return a[i] + (a[i + 1] - a[i]) * (k - i)
  }
  return lookup
}
const tables = new Map()
export function rgbTransfer(profile) {
  if (!tables.has(profile))
    tables.set(
      profile,
      transfer[profile].map((fn) => table(fn)),
    )
  return tables.get(profile)
}
export function autoEV(data, weights) {
  // Median of non-black log luminance, constrained by the top 0.5%.
  const h = new Uint32Array(1536)
  let count = 0
  const skip = 3 * Math.max(1, Math.floor(data.length / 480000))
  const [r, g, b] = weights
  for (let i = 0; i < data.length; i += skip) {
    const y = data[i] * r + data[i + 1] * g + data[i + 2] * b
    if (!(y > 2 ** -16)) continue
    h[Math.max(0, Math.min(1535, Math.floor(1024 + 64 * Math.log2(y))))]++
    count++
  }
  if (!count) return 0
  const q = (v) => {
    let n = 0
    for (let i = 0; i < h.length; i++) if ((n += h[i]) >= count * v) return (i + 0.5 - 1024) / 64
    return 0
  }
  return Math.round(Math.max(-5, Math.min(5, Math.log2(0.18) - q(0.5), 0.75 - q(0.995))) * 100) / 100
}
export function estimatedKelvin(info) {
  if (info?.kelvin) return info.kelvin
  // Only an estimate, for the relative display white slider. When the
  // camera lists channel gains, derive a red-to-blue bias around daylight.
  const w = info?.balance
  if (!w || !(w[2] > 0 && w[0] > 0) || info.balanceApplied) return 5500
  return Math.round(Math.min(13000, Math.max(2100, 5500 * (w[0] / w[2]) ** 0.38)) / 10) * 10
}
export function balanceGains(temperature, tint) {
  const t = temperature * 0.0095,
    g = tint * 0.0038
  return [2 ** (t + g), 2 ** -g, 2 ** (-t + g)]
}
export function neutralSettings(r, g, b) {
  if (!(r > 0 && g > 0 && b > 0)) throw Error('请取样明亮的中性灰位置')
  const temperature = Math.log2(b / r) / 0.019
  const tint = Math.log2(g / Math.sqrt(b * r)) / 0.0076
  return {
    temperature: Math.min(100, Math.max(-100, Math.round(temperature))),
    tint: Math.min(150, Math.max(-150, Math.round(tint))),
  }
}
// Piecewise monotone cubic interpolation also permits descending segments
// and extrema at the supplied points. Normalised domain, 0..255 control points.
export function pointMap(points) {
  if (!points?.length) return
  const list = points.map((p) => p.map((v) => v / 255)),
    last = list.length - 1
  const d = list.slice(1).map(([x, y], i) => (y - list[i][1]) / (x - list[i][0]))
  const tangent = list.map((_, i) =>
    i === 0
      ? d[0]
      : i === last
        ? d.at(-1)
        : d[i - 1] * d[i] <= 0
          ? 0
          : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]),
  )
  return table((v) => {
    if (v <= list[0][0]) return list[0][1]
    if (v >= list[last][0]) return list[last][1]
    let i = 0
    while (list[i + 1][0] < v) i++
    const [x, y] = list[i],
      [x1, y1] = list[i + 1],
      dx = x1 - x,
      t = (v - x) / dx
    return clamp01(y + smooth(t) * (y1 - y) + t * (1 - t) * dx * ((1 - t) * tangent[i] - t * tangent[i + 1]))
  }, 4096)
}
const deg = [0, 30, 60, 120, 180, 240, 275, 320, 360]
const names = Object.keys(rawColors)
export function colorMixer(m) {
  if (!Object.values(m).some((row) => Object.values(row).some(Boolean))) return
  const mix = Object.fromEntries(
    ['hue', 'saturation', 'luminance'].map((k) => [k, names.map((n) => m[k]?.[n] || 0)]),
  )
  const a = new Float32Array(720 * 3)
  for (let j = 0; j < 720; j++) {
    const h = j * 0.5
    let p = 0
    while (deg[p + 1] < h) p++
    const q = (p + 1) % 8,
      s = smooth((h - deg[p]) / (deg[p + 1] - deg[p]))
    const at = (k) => mix[k][p] * (1 - s) + mix[k][q] * s
    a[j * 3] = at('hue') * 0.36
    a[j * 3 + 1] = at('saturation') * 0.01
    a[j * 3 + 2] = at('luminance') * 0.01
  }
  return (rgb) => {
    const [r, g, b] = rgb,
      min = Math.min(r, g, b),
      max = Math.max(r, g, b),
      chroma = max - min
    if (chroma < 0.00001) return
    let h = (r === max ? (g - b) / chroma : g === max ? 2 + (b - r) / chroma : 4 + (r - g) / chroma) * 60
    if (h < 0) h += 360
    const k = Math.min(719, Math.floor(h * 2)) * 3
    let light = (max + min) * 0.5
    if (light <= 0 || light >= 1) return
    const sat = chroma / (1 - Math.abs(2 * light - 1))
    const amount = smooth(Math.min(chroma, sat) * 5)
    h = ((h + 360 + a[k] * amount) % 360) / 60
    light = clamp01(light + a[k + 2] * amount * light * (1 - light) * 1.3)
    const c = (1 - Math.abs(2 * light - 1)) * clamp01(sat * (1 + amount * a[k + 1]))
    const p = c * (1 - Math.abs((h % 2) - 1)),
      base = light - 0.5 * c
    rgb[0] = base + (h < 1 || h >= 5 ? c : h < 2 || h >= 4 ? p : 0)
    rgb[1] = base + (h >= 1 && h < 3 ? c : h < 4 ? p : 0)
    rgb[2] = base + (h >= 3 && h < 5 ? c : h >= 2 ? p : 0)
  }
}
export function splitTone(o) {
  const zones = Object.keys(zoneNames)
    .map((k) => [k, o.grade[k]])
    .filter(([, q]) => q && (q.saturation || q.luminance))
  if (!zones.length) return
  const table = new Float32Array(1025 * 3)
  for (const [k, q] of zones) {
    const h = (q.hue || 0) / 60,
      s = (q.saturation || 0) * 0.01
    const base = [0, 4, 2].map((d) => clamp01(Math.abs(((d + h) % 6) - 3) - 1))
    const luma = 0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2]
    for (let i = 0; i <= 1024; i++) {
      const y = i / 1024
      const v = clamp01(y + o.balance * 0.003)
      const d = 0.15 + o.blending * 0.0035
      const shadows = 1 - smooth((v - 0.32 + d) / (2 * d)),
        lights = smooth((v - 0.68 + d) / (2 * d))
      const weight =
        k === 'global' ? 1 : k === 'shadows' ? shadows : k === 'highlights' ? lights : 1 - shadows - lights
      for (let c = 0; c < 3; c++)
        table[3 * i + c] +=
          weight * ((base[c] - luma) * s * 0.43 + (q.luminance || 0) * 0.003) * 4 * y * (1 - y)
    }
  }
  return table
}
export function curves(o) {
  const maps = ['composite', 'red', 'green', 'blue'].map((k) => pointMap(o.curves[k]))
  const values = [o.curveShadows, o.darks, o.lights, o.curveHighlights]
  if (!maps.some(Boolean) && !values.some(Boolean)) return
  const all = maps[0]
  const param = values.some(Boolean)
    ? table((v) => {
        let delta = 0
        for (let i = 0; i < 4; i++) {
          const s = Math.max(0, 1 - Math.abs(v * 4 - i - 0.5) / 1.5)
          delta += values[i] * s * s * (3 - 2 * s)
        }
        return v + v * (1 - v) * delta * 0.006
      }, 1024)
    : null
  return (rgb) => {
    for (let i = 0; i < 3; i++) {
      if (rgb[i] < 0 || rgb[i] > 1) continue
      let v = param ? param(rgb[i]) : rgb[i]
      if (all) v = all(v)
      rgb[i] = maps[i + 1] ? maps[i + 1](v) : v
    }
  }
}
export function profileToPreview(profile) {
  if (profile === 'srgb') return
  const matrices = {
    'display-p3': [1.22494, -0.22494, 0, -0.042057, 1.042057, 0, -0.019637, -0.078636, 1.098273],
    'adobe-rgb': [1.3983, -0.3983, 0, 0, 1, 0, 0, -0.04294, 1.04294],
    rec2020: [1.66049, -0.58764, -0.07285, -0.12455, 1.1329, -0.00835, -0.01815, -0.10058, 1.11873],
    prophoto: [2.03437, -0.72763, -0.30674, -0.22883, 1.23175, -0.00292, -0.00857, -0.15327, 1.16184],
  }
  const m = matrices[profile]
  const from = rgbTransfer(profile)[1],
    to = rgbTransfer('srgb')[0]
  return (rgb) => {
    const r = from(rgb[0]),
      g = from(rgb[1]),
      b = from(rgb[2])
    for (let c = 0; c < 3; c++) rgb[c] = to(m[3 * c] * r + m[3 * c + 1] * g + m[3 * c + 2] * b)
  }
}
