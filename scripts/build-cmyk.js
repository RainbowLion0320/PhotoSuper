// Reproduce the editor's generic (non-ICC) separation table. The 33³
// lattice nodes are exactly representable as binary fractions.
import helpers from 'ag-psd/dist/helpers.js'
import { writeFileSync } from 'node:fs'
import { deflateSync } from 'node:zlib'
const data = Buffer.alloc(33 ** 3 * 4 * 4)
const value = []
let offset = 0
for (let r = 0; r <= 32; r++)
  for (let g = 0; g <= 32; g++)
    for (let b = 0; b <= 32; b++) {
      helpers.rgbToCmykValues(r / 32, g / 32, b / 32, value)
      for (let i = 0; i < 4; i++) {
        data.writeFloatLE(value[i], offset)
        offset += 4
      }
    }
writeFileSync(new URL('../assets/color/generic-cmyk.bin', import.meta.url), deflateSync(data, { level: 9 }))
