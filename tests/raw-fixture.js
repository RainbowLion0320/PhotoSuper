// A synthetic linear-sRGB Bayer target. No camera photograph is bundled.
import { fields, assembleTiff } from '../core/tiff-ifd.js'
import { pathToFileURL } from 'node:url'
import { writeFileSync } from 'node:fs'

export function rawFixture({ width = 224, height = 144, orientation = 1, gain = 1 } = {}) {
  const dir = fields(true),
    { ints, field, ascii } = dir
  const ratio = (id, values, signed = false) => {
    const buffer = new Uint8Array(values.length * 8),
      v = new DataView(buffer.buffer)
    values.forEach((value, i) => {
      v.setInt32(i * 8, Math.round(value * 1e6), true)
      v.setUint32(i * 8 + 4, 1e6, true)
    })
    field(id, signed ? 10 : 5, buffer)
  }
  const bytes = (id, ...parts) => field(id, 1, Uint8Array.from(parts))
  ints(254, 0, true)
  ints(256, width, true)
  ints(257, height, true)
  ints(258, 16)
  ints(259, 1)
  ints(262, 32803)
  ascii(271, 'PhotoSuper')
  ascii(272, 'Studio 1')
  ints(274, orientation)
  ints(277, 1)
  ints(278, height, true)
  ints(284, 1)
  ints(33421, [2, 2])
  bytes(33422, 0, 1, 1, 2)
  bytes(50706, 1, 4, 0, 0)
  bytes(50707, 1, 1, 0, 0)
  ascii(50708, 'PhotoSuper Studio 1')
  bytes(50710, 0, 1, 2)
  ints(50711, 1)
  ints(50713, [1, 1])
  ints(50714, 256)
  ints(50717, 16383, true)
  ints(50719, [0, 0], true)
  ints(50720, [width, height], true)
  ints(50778, 21)
  ratio(
    50721,
    [3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259, 1.0572252],
    true,
  )
  ratio(50728, [1, 1, 1])
  ints(50829, [0, 0, height, width], true)
  const ex = fields(true)
  ex.ints(34855, 320)
  ex.ascii(36867, '2025:08:10 15:14:24')
  ex.ratio(33434, 1 / 250)
  ex.ratio(33437, 2.8)
  ex.ratio(37386, 50)
  ex.ascii(42036, 'Demo 50 mm')
  dir.add(34665, ex)
  const raster = new Uint8Array(width * height * 2)
  const v = new DataView(raster.buffer)
  const colors = [
    [0.63, 0.061, 0.039],
    [0.063, 0.45, 0.089],
    [0.042, 0.066, 0.69],
    [0.42, 0.115, 0.42],
    [0.045, 0.47, 0.54],
    [0.74, 0.42, 0.038],
    [0.53, 0.245, 0.14],
    [0.002, 0.002, 0.002],
  ]
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const u = ((x >> 1) * 2) / width,
        t = ((y >> 1) * 2) / height
      const c = (x & 1) + (y & 1)
      const z =
        t < 0.36 ? colors[Math.floor(u * 8)][c] : t < 0.6 ? 0.18 : t < 0.8 ? u ** 2 : Math.floor(u * 8) / 7
      v.setUint16((x + y * width) * 2, Math.round(256 + 16127 * Math.min(1, z * gain)), true)
    }
  dir.segments = [raster]
  return assembleTiff([dir], true)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  writeFileSync(process.argv[2], rawFixture({ width: 1008, height: 672 }), { flag: 'wx' })
}
