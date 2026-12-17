import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { assembleExr } from '../core/exr-output.js'
import { scenePrimaries } from '../core/scene-color.js'
import { applyOperation, openDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { saveLight } from '../core/light-save.js'
import { pixelsToCanvas } from '../core/field-pixels.js'
import { renderPrecise } from '../core/compositor.js'
import { nativeData } from '../core/precision.js'
import { exrMethods } from '../core/exr-index.js'

export function sceneFile({
  width = 185,
  height = 103,
  compression = 'zip',
  tileSize = 32,
  x = -27,
  y = -11,
  aux = true,
  other = true,
} = {}) {
  const n = width * height
  const planes = ['R', 'G', 'B', 'A', ...(aux ? ['Z', 'ID'] : [])].map((name) => ({
    name,
    type: name === 'ID' ? 0 : 2,
    samples: name === 'ID' ? new Uint32Array(n) : new Float32Array(n),
  }))
  for (let j = 0, i = 0; j < height; j++)
    for (let k = 0; k < width; k++, i++) {
      const u = k / width,
        v = j / height
      const peak = (cx, cy, r) => Math.exp(-((u - cx) ** 2 * 3 + (v - cy) ** 2) * r)
      const flash = 64 * peak(0.64, 0.285, 560) + 6 * peak(0.6, 0.31, 45)
      const base = 0.02 + v * 0.04,
        blue = 2.8 * peak(0.3, 0.63, 50)
      const alpha = u < 0.06 ? 0.25 : u < 0.12 ? 0.5 : 1
      const swatch = j > height * 0.88
      const light = swatch ? 2 ** (Math.floor(u * 16) - 9) : 0
      planes[0].samples[i] =
        (swatch ? light : base + flash + blue * 0.028 - 0.11 * peak(0.16, 0.2, 18)) * alpha
      planes[1].samples[i] = (swatch ? light : base + flash * 0.39 + blue * 0.54) * alpha
      planes[2].samples[i] = (swatch ? light : base * 2.4 + flash * 0.07 + blue) * alpha
      planes[3].samples[i] = alpha
      if (aux) {
        planes[4].samples[i] = 0.125 + 32 * v + 2 * u
        planes[5].samples[i] = i === 7 ? 0xfafafaff : (j * 3 + k) % 31
      }
    }
  const parts = [{ name: 'Beauty', planes }]
  if (other)
    parts.push({
      name: '反射 · Left',
      planes: planes.slice(0, 3).map((c, i) => ({ ...c, samples: planes[2 - i].samples })),
    })
  return assembleExr(parts, width, height, {
    compression,
    tileSize,
    x,
    y,
    primaries: scenePrimaries.srgb,
    layout: 'multipart',
  })
}
export function lightDot(d) {
  return applyOperation(d, {
    op: 'image',
    x: 37,
    y: 15,
    name: '修改一个像素',
    canvas: pixelsToCanvas({ width: 1, height: 1, data: Float32Array.of(2.75, 0.25, -0.125, 1) }),
  })
}
export function lightDocument() {
  const d = openDocument(sceneFile(), { light: { embed: true } })
  lightDot(d)
  return d
}
const root = 'output/playwright'
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = process.argv[2] || root
  mkdirSync(dir, { recursive: true })
  const put = (name, bytes) => writeFileSync(join(dir, 'light-' + name), bytes)
  const scene = sceneFile()
  put('scene.exr', scene)
  const d = openDocument(scene, { light: { embed: true } })
  const pixels = renderPrecise(d)
  const data = new Uint8Array(pixels.data.buffer)
  put('frame.raw', data)
  for (const precision of ['half', 'float'])
    for (const compression of exrMethods.slice(0, 10))
      for (const tileSize of [undefined, 32]) {
        const bytes = saveLight(d, { precision, compression, tileSize, x: -21, y: -7 })
        const p = openDocument(bytes, { light: { alpha: 'straight' } })
        put(precision + '-' + compression + '-' + (tileSize || 'scan') + '.exr', bytes)
        put(
          precision + '-' + compression + '-' + (tileSize || 'scan') + '.raw',
          new Uint8Array(nativeData(p.layers[0].canvas).data.buffer),
        )
      }
  for (const layout of ['layers', 'multipart'])
    for (const tileSize of [undefined, 32]) {
      put(
        layout + '-' + (tileSize || 'scan') + '.exr',
        saveLight(d, { layout, tileSize, compression: 'piz' }),
      )
    }
  for (const endian of ['big', 'little'])
    put(endian + '.pfm', saveLight(d, { format: 'pfm', endian, scale: 2 }))
  put('scene.hdr', saveLight(d, { format: 'hdr' }))
  put('xyz.hdr', saveLight(d, { format: 'hdr', xyze: true }))
  put('opacity.psd', saveDocument(openDocument(scene, { light: { alpha: 'channel', embed: true } })))
  lightDot(d)
  const psd = saveDocument(d),
    again = verifySaved(d, psd)
  put('retouched.psd', psd)
  put('update.exr', saveLight(again, { mode: 'update' }))
  put('original.exr', saveLight(again, { mode: 'original' }))
}
