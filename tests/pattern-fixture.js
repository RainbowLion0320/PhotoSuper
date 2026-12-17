import { mkdirSync, writeFileSync } from 'node:fs'
import { makePattern, writePAT, writeGimp } from '../core/pattern-library.js'
const dir = 'output/playwright/'
mkdirSync(dir, { recursive: true })
const items = []
for (let n = 0; n < 9; n++) {
  const w = 28 + 4 * (n % 3),
    h = 22 + 5 * Math.floor(n / 3)
  const pixels = new Uint8Array(w * h * 4)
  for (let i = 0; i < w * h; i++) {
    const x = i % w,
      y = Math.floor(i / w)
    const k = (x * 7 + y * 13 + n * 3) % 37
    pixels.set([k * 5 + (n % 4) * 15, 100 + n * 12, 241 - k * 4, k < 4 ? 0 : k < 12 ? 146 : 255], 4 * i)
  }
  items.push(makePattern(w, h, pixels, '织纹 ' + (n + 1), '18722af1-135c-41b9-a474-34b12669747' + n))
}
writeFileSync(dir + 'weave.pat', writePAT(items))
writeFileSync(dir + 'gimp-03.pat', writeGimp(items[2].pattern))
