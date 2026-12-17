// Draw a named editable fill with independent color and opacity stops,
// then edit its mask using the classic gradient path.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { ok } from 'node:assert'
import { runCorpus } from './corpus.js'
import { applyOperation as act, saveDocument, openDocument, locate } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { gradientStyles } from '../core/shape-edit.js'
import { gradientLine } from '../core/gradient-tool.js'
import { userMask } from '../core/user-mask.js'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
function measure(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    ok(statSync(file).size <= 512 * 1024 * 1024)
    const d = openDocument(readFileSync(file)),
      key = hash(file)
    ok(d.compatibility.editable)
    row.fixed = !!d.fixedChannels
    const { width: w, height: h } = d
    const n = parseInt(key.slice(0, 3), 16)
    const style = gradientStyles[n % gradientStyles.length]
    const line = [0.07 * w, 0.88 * h, 0.89 * w, 0.18 * h]
    row.style = style
    row.line = line
    const g = {
      line,
      gradient: {
        style,
        method: 'perceptual',
        dither: true,
        stops: [
          { color: '#163548' },
          { color: '#ab7642', offset: 0.47, midpoint: 0.26 },
          { color: '#f7cd85' },
        ],
        opacityStops: [
          { offset: 0, opacity: 0.62 },
          { offset: 0.63, opacity: 1 },
          { offset: 0.88, opacity: 0.25 },
          { offset: 1, opacity: 0.8 },
        ],
      },
    }
    if (row.fixed) {
      act(d, { op: 'gradient', id: d.layers[0].id, ...g })
    } else {
      act(d, { op: 'select', kind: 'all' })
      const id = act(d, { op: 'gradientLayer', name: 'Ramp', blendMode: 'soft light', opacity: 0.61, ...g })
      act(d, { op: 'gradient', id, target: 'mask', line: [0, 0, w, h], color: '#f0f0f0', end: '#191919' })
      const mask = userMask(locate(d, id).l)
      const data = mask.canvas.getContext('2d').getImageData(0, 0, w, h).data
      const values = new Uint8Array(w * h)
      for (let i = 0; i < values.length; i++) values[i] = data[4 * i]
      row.mask = hash(values)
    }
    const data = saveDocument(d)
    const out = verifySaved(d, data)
    if (!row.fixed) {
      const end = gradientLine(out, out.layers.at(-1))
      ok(
        end.every((x, i) => Math.abs(x - line[i]) < 0.0001),
        'gradient position',
      )
    }
    row.name = key.slice(0, 24) + (d.psb ? '.psb' : '.psd')
    if (process.env.PHOTOSUPER_VERIFY_DIR)
      writeFileSync(join(process.env.PHOTOSUPER_VERIFY_DIR, row.name), data, { flag: 'wx' })
    row.ok = true
  } catch (e) {
    row.error = e.message
  }
  return row
}
runCorpus(measure)
