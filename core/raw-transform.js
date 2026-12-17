// Integer rotations, reflections, translations and pixel crops have an exact
// inverse. Copy the original encoded words (including hidden RGB, CMYK black,
// Lab and HDR samples) without sending them through a display color space.
import { check } from './surface.js'
import { composeMatrix } from './paths.js'
import { inverseMatrix } from './projective.js'
import { layerBytes, layerChannelData } from './pixel-preservation.js'

export function gridTransform(matrix) {
  if (!matrix[8]) return
  const a = matrix.map((v) => v / matrix[8])
  if (a.some((v) => !Number.isFinite(v) || Math.abs(v - Math.round(v)) > 1e-8)) return
  const [xx, xy, x, yx, yy, y, p, q] = a.map(Math.round)
  if (
    p ||
    q ||
    Math.abs(xx) + Math.abs(xy) !== 1 ||
    Math.abs(yx) + Math.abs(yy) !== 1 ||
    Math.abs(xx * yy - yx * xy) !== 1
  )
    return
  return [xx, xy, x, yx, yy, y, 0, 0, 1]
}
// Each map converts integer positions *local* to the current raster into
// positions local to the original channel. A clipped view can be composed
// with a second rotation without keeping the intermediate image alive.
export function sampleMap(m, src, out, prior) {
  const exact = gridTransform(m)
  if (!exact) return
  const [a, c, e, b, d, f] = inverseMatrix(exact)
  const tx = (out.left || 0) + 0.5,
    ty = (out.top || 0) + 0.5
  const x = Math.round(a * tx + c * ty + e - (src.left || 0) - 0.5)
  const y = Math.round(b * tx + d * ty + f - (src.top || 0) - 0.5)
  const width = out.width ?? out.canvas.width,
    height = out.height ?? out.canvas.height
  const sw = src.width ?? src.canvas.width,
    sh = src.height ?? src.canvas.height
  if (prior && (prior.width !== sw || prior.height !== sh)) return
  for (const i of [0, width - 1])
    for (const j of [0, height - 1]) {
      const u = a * i + c * j + x,
        v = b * i + d * j + y
      if (u < 0 || u >= sw || v < 0 || v >= sh) return
    }
  const local = [a, b, c, d, x, y]
  return {
    width,
    height,
    sourceWidth: prior?.sourceWidth ?? sw,
    sourceHeight: prior?.sourceHeight ?? sh,
    coordinates: prior ? composeMatrix(prior.coordinates, local) : local,
  }
}
export function permuteBytes(raw, map, depth) {
  const {
    sourceWidth: sw,
    sourceHeight: sh,
    width: w,
    height: h,
    coordinates: [a, b, c, d, x, y],
  } = map
  const step = depth / 8
  check([1, 2, 4].includes(step) && raw.length === step * sw * sh, '变换的原始通道尺寸不一致')
  const output = new Uint8Array(w * h * step)
  const dx = step * (a + b * sw),
    dy = step * (c + d * sw)
  for (let j = 0, pos = 0, row = step * (x + y * sw); j < h; j++, row += dy) {
    if (dx === step) {
      output.set(raw.subarray(row, row + w * step), pos)
      pos += w * step
      continue
    }
    for (let i = 0, index = row; i < w; i++, index += dx) {
      output[pos++] = raw[index]
      if (step > 1) output[pos++] = raw[index + 1]
      if (step > 2) {
        output[pos++] = raw[index + 2]
        output[pos++] = raw[index + 3]
      }
    }
  }
  return output
}
export function permuteLayer(original, old, id, depth, map) {
  if (!map) return
  const channel = old.channels.find((p) => p.id === id)
  if (!channel || !channel.length) return
  check(
    old.right - old.left === map.sourceWidth && old.bottom - old.top === map.sourceHeight,
    '原图层与变换范围不一致',
  )
  const raw = layerBytes(original, channel, map.sourceWidth, map.sourceHeight, depth, old.psb)
  return layerChannelData(permuteBytes(raw, map, depth), map.width, map.height, depth, old.psb)
}

import { compositePlanes, unpackRows, encodePlane, assembledPlanes, colorCount } from './merged.js'
// Auxiliary planes are transformed independently and attached by savePlates.
// An implicit merged alpha reserves its original index ahead of named planes.
export function remapComposite(original, source, fresh, next, geometry) {
  const { map, plates } = geometry
  const { width, height, depth, psb } = next
  check(geometry.width === width && geometry.height === height, '合成图变换后的尺寸有误')
  const count = colorCount(source.mode)
  const raw = map ? compositePlanes(original, source) : null
  const rendered = compositePlanes(fresh, next)
  const alpha = next.hasMergedAlpha || (source.hasMergedAlpha && plates > 0)
  const rowBytes = (width * depth) / 8
  const pack = (bytes) => encodePlane(bytes, rowBytes, height, psb, rendered.codec)
  const list = []
  if (map)
    check(
      map.width === width &&
        map.height === height &&
        map.sourceWidth === source.width &&
        map.sourceHeight === source.height,
      '合成通道变换范围无效',
    )
  for (let i = 0; i < count + Number(alpha); i++) {
    if (raw && (i < count || source.hasMergedAlpha)) {
      const data = unpackRows(raw.list[i], (source.width * depth) / 8, source.height, source.psb)
      list.push(pack(permuteBytes(data, map, depth)))
    } else if (rendered.list[i]) list.push(rendered.list[i])
    else {
      const fill = new Uint8Array(rowBytes * height)
      if (depth === 32) {
        const v = new DataView(fill.buffer)
        for (let j = 0; j < fill.length; j += 4) v.setFloat32(j, 1)
      } else fill.fill(255)
      list.push(pack(fill))
    }
  }
  return {
    alpha,
    channels: list.length,
    parts: [...assembledPlanes(list, rendered.codec), raw?.trailing || rendered.trailing],
  }
}
