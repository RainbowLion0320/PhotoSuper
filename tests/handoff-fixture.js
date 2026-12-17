import { applyOperation as edit, createDocument as create, saveDocument as save } from '../core/document.js'
import { attachData } from '../core/precision.js'

// Noncanonical values distinguish the unmodified master from a delivery copy.
// Include hidden RGB, mask coverage, transparency and a named spot ink.
export function sample16(psb) {
  const d = create(12, 6, null, { depth: 16, psb })
  edit(d, { op: 'rect', x: 2, y: 1, width: 8, height: 3, color: '#a1b2c3', name: '颜色 Δ' })
  edit(d, {
    op: 'channel', action: 'add', name: '洋红 印', kind: 'spot',
    color: '#fc3198', opacity: 0.5, value: 11,
  })
  edit(d, { op: 'channelToMask', id: 2, index: 0 })
  const l = d.layers[1]
  for (const c of [l.canvas, l.mask.canvas]) {
    const { width, height } = c
    const data = Uint16Array.from(
      { length: width * height * 4 },
      (_, i) => i % 4 === 3 ? 60002 : (i * 3329 + 11) % 65536,
    )
    attachData(c, { width, height, data })
  }
  d.plates[0].samples = Uint16Array.from({ length: 72 }, (_, i) => i * 733 + 17)
  return save(d)
}
