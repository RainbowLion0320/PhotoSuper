// ag-psd's generic separation samples, reproducible via scripts/build-cmyk.js.
// Load once per worker instead of solving for 35,937 colors on every preview.
import { genericInk } from '#color-bundle'
import { inflateBounded } from './channel-bytes.js'
import { clamp01 } from './blend.js'
let table
function read() {
  const bytes = inflateBounded(genericInk, 33 ** 3 * 16)
  const view = new DataView(bytes.buffer)
  const entries = new Float32Array(bytes.length / 4)
  for (let i = 0; i < entries.length; i++) entries[i] = view.getFloat32(4 * i, true)
  return entries
}
export function genericCmyk(r, g, b, result) {
  const v = (table ??= read())
  const x = clamp01(r) * 32,
    y = clamp01(g) * 32,
    z = clamp01(b) * 32
  const i = Math.min(31, Math.floor(x)),
    j = Math.min(31, Math.floor(y)),
    k = Math.min(31, Math.floor(z))
  const u = x - i,
    t = y - j,
    w = z - k
  const base = ((i * 33 + j) * 33 + k) * 4
  result[0] = result[1] = result[2] = result[3] = 0
  for (let a = 0; a < 2; a++)
    for (let c = 0; c < 2; c++)
      for (let d = 0; d < 2; d++) {
        const weight = (a ? u : 1 - u) * (c ? t : 1 - t) * (d ? w : 1 - w)
        const start = base + 4356 * a + 132 * c + 4 * d
        for (let n = 0; n < 4; n++) result[n] += v[start + n] * weight
      }
}
