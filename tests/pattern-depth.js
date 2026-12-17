// Native precision crop -> PAT -> editable fill -> PSD/PSB -> edited comparison.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import { surface, createDocument, applyOperation as edit, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { attachData } from '../core/precision.js'
import { documentPatterns } from '../core/pattern-tool.js'
import { writePAT, readPAT } from '../core/pattern-library.js'

const root = process.argv[2],
  cases = []
const browser = root === '--browser'
if (browser) mkdir('output/playwright', { recursive: true })
else {
  mkdir(root)
  for (const sub of ['input', 'expected', 'presets']) mkdir(join(root, sub))
}

function capture(bits, style) {
  const w = 25,
    h = 26,
    width = w + 5,
    height = h + 4
  const d = createDocument(width, height, null, { depth: bits })
  const layer = d.layers[0],
    canvas = surface(width, height)
  layer.canvas = canvas
  const ctx = canvas.getContext('2d'),
    im = ctx.createImageData(width, height)
  const data =
    bits === 32 ? new Float32Array(im.data.length) : bits === 16 ? new Uint16Array(im.data.length) : im.data
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = ((y + 1) * width + x + 3) * 4
      const rgba =
        style === 'hdr'
          ? [x / 7 - 0.61, y / 9, ((x * 11 + y * 17) % 256) / 55, 0.5 + 0.49 * Math.cos((x + 2 * y) / 4)]
          : style === 'cut'
            ? [
                x / 24,
                y / 25,
                (x + y) % 2,
                x % 3 === 0 && y % 4 === 0 ? 0 : (1 + ((y * 33 + x * 71) % 255)) / 255,
              ]
            : [
                ((x * 65 + y * 223 + x * y * 7) % 257) / 256,
                ((215 * x + 31 * y + 43 * x * y) % 257) / 256,
                ((x * 101 + y * 157 + 177 * x * y) % 257) / 256,
                1,
              ]
      for (let k = 0; k < 4; k++)
        data[i + k] = bits === 32 ? rgba[k] : Math.round(rgba[k] * (bits === 16 ? 65535 : 255))
    }
  if (bits === 8) ctx.putImageData(im, 0, 0)
  else attachData(canvas, { width, height, data })
  edit(d, {
    op: 'pattern',
    action: 'define',
    name: '纹理 ' + bits,
    id: layer.id,
    selection: { x: 3, y: 1, width: w, height: h },
  })
  const entries = documentPatterns(d)
  assert.equal(entries[0].depth, bits)
  const bytes = writePAT(entries)
  assert.deepEqual(writePAT(readPAT(bytes).entries), bytes)
  if (!browser) write(join(root, 'presets', style + bits + '.pat'), bytes)
  return bytes
}
if (browser) {
  const bytes = capture(16, 'cut')
  const d = createDocument(173, 121, '#000000', { depth: 32 })
  edit(d, { op: 'pattern', action: 'import', bytes })
  edit(d, { op: 'patternLayer', patternId: '@last', name: 'Weave', scale: 1.75, angle: 29, x: 5, y: 2 })
  write('output/playwright/pattern-depth-input.psd', saveDocument(d))
  write('output/playwright/pattern-depth-original.pat', bytes)
  process.exit(0)
}
const transforms = [
  [1.75, 29, 5, 2, 0.82, -34, -7, 3],
  [0.35, 30, 2, -4, 0.63, 45, 6, 9],
  [1, 90, 0, 0, 1.75, 0, 4, 5],
  [0.25, 0, -5, 3, 1.5, -29, 17, 9],
]
for (const bits of [8, 16, 32]) {
  for (const style of ['noise', 'cut', ...(bits === 32 ? ['hdr'] : [])]) {
    const preset = capture(bits, style)
    for (const depth of style === 'hdr' ? [32] : [8, 16, 32]) {
      for (const [i, [scale, angle, x, y, scale2, angle2, x2, y2]] of transforms.entries()) {
        const stem = style + bits + '-to-' + depth + '-' + i
        const psb = !!(i % 2),
          file = stem + (psb ? '.psb' : '.psd')
        let d = createDocument(173, 121, '#000000', { depth, psb })
        edit(d, { op: 'pattern', action: 'import', bytes: preset })
        const id = edit(d, {
          op: 'patternLayer',
          name: 'Weave',
          patternId: '@last',
          scale,
          angle,
          x,
          y,
          linked: true,
        })
        const first = saveDocument(d)
        d = verifySaved(d, first)
        assert.deepEqual(writePAT(documentPatterns(d)), preset)
        edit(d, { op: 'patternLayer', id, scale: scale2, angle: angle2, x: x2, y: y2 })
        const after = saveDocument(d)
        d = verifySaved(d, after)
        const records = documentPatterns(d)
        assert.deepEqual(writePAT(records.filter((r) => r.depth === bits)), preset)
        assert.equal(records.length, bits === depth ? 1 : 2)
        const fill = d.layers.find((l) => l.vectorFill)?.vectorFill
        assert.equal(records.find((r) => r.pattern.id === fill.id)?.depth, depth)
        write(join(root, 'input', file), first)
        write(join(root, 'expected', file), after)
        cases.push({
          file,
          style,
          bits,
          depth,
          before: [scale, angle, x, y],
          after: [scale2, angle2, x2, y2],
        })
      }
    }
  }
}
write(join(root, 'input', 'cases.json'), JSON.stringify(cases, null, 2))
console.log(cases.length, 'pattern comparisons created')
