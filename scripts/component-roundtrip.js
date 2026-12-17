// On each compatible source, paint the last color channel through a
// rectangular selection. Retain existing pixel layers wherever possible.
import { readFileSync, writeFileSync, statSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { runCorpus } from './corpus.js'
import { openDocument, applyOperation as act, saveDocument, flatten, locate } from '../core/document.js'
import { componentNames } from '../core/channels.js'
import { layerFrame } from '../core/component-edit.js'
import { verifySaved } from '../core/audit.js'

const directory = process.env.PHOTOSUPER_VERIFY_DIR
function area(d, l) {
  if (!l.canvas || l.type !== 'pixel' || l.locked || l.protected?.composite) return
  const { width, height, data } = layerFrame(l, d.depth)
  const x0 = Math.max(0, -l.left),
    x1 = Math.min(width, d.width - l.left)
  const y0 = Math.max(0, -l.top),
    y1 = Math.min(height, d.height - l.top)
  if (x1 <= x0 || y1 <= y0) return
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++)
      if (data[4 * (y * width + x) + 3] > 0)
        return { x: x + l.left, y: y + l.top, width: Math.min(x1 - x, 127), height: Math.min(y1 - y, 73) }
}
function measure(path) {
  const row = { file: relative(process.cwd(), path) }
  try {
    if (statSync(path).size > 512 * 1024 * 1024) throw Error('size')
    const d = openDocument(readFileSync(path))
    row.mode = d.mode
    row.depth = d.depth
    if (d.fixedChannels) return { ...row, skipped: 'fixed' }
    if (!d.compatibility.editable) throw Error('read only')
    const layers = flatten(d.layers)
    let selection, layer
    for (const l of layers) {
      selection = area(d, l)
      if (selection) {
        layer = l
        break
      }
    }
    if (!layer) {
      const width = Math.min(d.width, 127),
        height = Math.min(d.height, 73)
      const id = act(d, { op: 'rect', x: 0, y: 0, width, height, color: '#47825c', name: 'Components' })
      layer = locate(d, id).l
      selection = { x: 0, y: 0, width, height }
      row.added = true
    }
    const index = componentNames[d.mode].length - 1
    row.layer = flatten(d.layers).indexOf(layer)
    row.index = index
    row.selection = selection
    act(d, { op: 'component', id: layer.id, action: 'fill', value: 97, index, selection })
    const bytes = saveDocument(d)
    verifySaved(d, bytes)
    const key = createHash('sha256').update(path).digest('hex')
    row.name = key + (d.psb ? '.psb' : '.psd')
    if (directory) writeFileSync(join(directory, row.name), bytes, { flag: 'wx' })
  } catch (e) {
    row.error = e.message
  }
  return row
}
runCorpus(measure)
