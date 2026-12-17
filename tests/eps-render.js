// Optional independent renderer. Only feeds internally generated fixtures,
// never imported PostScript files or paths supplied by documents.
import '../cli/engine.js'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { loadImage, createCanvas } from '@napi-rs/canvas'
import { createDocument, applyOperation as edit } from '../core/document.js'
import { saveEps } from '../core/eps-write.js'

const gs = process.env.GS_BIN || 'gs'
const scratch = mkdtempSync(join(tmpdir(), 'photosuper-press-'))
const w = 85,
  h = 47
let count = 0
async function render(doc, settings) {
  const path = join(scratch, 'input.eps'),
    out = join(scratch, 'proof.png')
  writeFileSync(path, saveEps(doc, settings))
  execFileSync(
    gs,
    [
      '-dSAFER',
      '-dBATCH',
      '-dNOPAUSE',
      '-dEPSCrop',
      '-dFirstPage=1',
      '-dLastPage=1',
      '-q',
      '-r144',
      '-sDEVICE=png16m',
      '-sOutputFile=' + out,
      path,
    ],
    { timeout: 15000 },
  )
  const img = await loadImage(out)
  assert.deepEqual([img.width, img.height], [w, h])
  const ctx = createCanvas(w, h).getContext('2d')
  ctx.drawImage(img, 0, 0)
  const data = ctx.getImageData(0, 0, w, h).data
  count++
  return { data, pixel: (x, y) => Array.from(data.slice((x + y * w) * 4, (x + y * w) * 4 + 3)) }
}
try {
  for (const mode of ['Bitmap', 'Grayscale', 'RGB', 'Lab', 'CMYK']) {
    const d = createDocument(w, h, '#ffffff', { mode: mode === 'Bitmap' ? 'RGB' : mode, resolution: 144 })
    edit(d, {
      op: 'rect',
      x: 8,
      y: 2,
      width: 55,
      height: 25,
      color: mode === 'Bitmap' ? '#000000' : '#d0274c',
    })
    if (mode === 'Bitmap') edit(d, { op: 'convertMode', mode, flatten: true })
    const binary = await render(d, { encoding: 'binary' })
    const a85 = await render(d, { encoding: 'ascii85', preview: 'tiff' })
    const hex = await render(d, { encoding: 'hex', preview: 'epsi' })
    assert(
      Buffer.from(binary.data).equals(Buffer.from(a85.data)) &&
        Buffer.from(binary.data).equals(Buffer.from(hex.data)),
    )
    assert(binary.pixel(2, 3).every((x) => x > 245))
    assert(binary.pixel(18, 9).some((x) => x < 155))
    if (mode === 'RGB') {
      assert.deepEqual(binary.pixel(18, 9), [208, 39, 76])
      const jpg = await render(d, { encoding: 'jpeg' })
      assert(jpg.pixel(18, 9).every((v, i) => Math.abs(v - [208, 39, 76][i]) < 8))
    }
  }
  const clipped = createDocument(w, h, '#aa0011', { resolution: 144 })
  const id = edit(clipped, {
    op: 'shape',
    kind: 'rectangle',
    x: 5,
    y: 3,
    width: 20,
    height: 16,
    color: '#000000',
  })
  edit(clipped, { op: 'path', action: 'save', id, name: 'clip' })
  edit(clipped, { op: 'path', action: 'clip', index: 0, flatness: 1 })
  const art = await render(clipped, { clip: true })
  assert.deepEqual(art.pixel(30, 30), [255, 255, 255])
  assert.deepEqual(art.pixel(15, 9), [0, 0, 0])
  const clear = createDocument(w, h, null, { resolution: 144 })
  edit(clear, { op: 'rect', x: 1, y: 1, width: 20, height: 15, color: '#123456' })
  const mark = await render(clear, {})
  assert.deepEqual(mark.pixel(70, 36), [255, 255, 255])
  assert.deepEqual(mark.pixel(14, 6), [18, 52, 86])
  console.log(count + ' self-generated EPS renders passed')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
