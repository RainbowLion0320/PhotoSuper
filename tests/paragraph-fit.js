// Synthetic area type only. Run with the Windows fonts named below.
import '../cli/engine.js'
import { writeFileSync as write, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
  locate,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { paragraphMetrics } from '../core/type-layout.js'
const root = process.argv[2]
mkdirSync(root)
const samples = [
  ['ArialMT', 'Proof typography tabular figures and text'],
  ['ArialMT', 'Reserve a quiet room by the lake.\nPrice $128.00 per night.'],
  ['Arial-BoldMT', 'JUNE 2026\nWeekends in the old town'],
  ['TimesNewRomanPSMT', 'The path across the meadow winds up to the ridge.'],
  ['Georgia', 'Fine typography and oldstyle figures, 1234567890.'],
  ['CourierNewPSMT', 'No. 1102-3984-1570\nPrice $140'],
  ['MicrosoftYaHei', '初春限定 双人入住两晚\n含双人早餐与接送服务。'],
  ['MicrosoftYaHei', '云端旅舍，等你一起看春日山野。\n预订 2026 / 04 / 12'],
  ['SimSun', '旅行札记 01\n在雨季之前出发，看看新发的嫩芽。'],
  ['SegoeUI', 'Five days in the mountains with fresh air and a clear sky.'],
  ['TimesNewRomanPS-ItalicMT', 'Up the river\nDown the stream\nBy the silver lake'],
  ['Consolas', 'item: 420 x 40\nDate: 2026-03-18\nType: A4'],
  ['ArialMT', 'Layered TEXT and styles for a working draft.'],
  ['MicrosoftYaHei', '山野日报｜雨后音乐节\n2026 年第三期'],
  ['Verdana', 'A narrow alley across the market square.\nEighteen vendors.'],
  ['ArialMT', 'agpyj\n12 / 01\nWeekend.'],
]

for (const [name, depth] of [
  ['single', 8],
  ['every', 16],
]) {
  const everyLine = depth === 16
  const d = create(600, 620, '#1c3644', { depth }),
    rows = []
  for (const [j, [font, text]] of samples.entries())
    for (let i = 0; i < 4; i++) {
      const size = i < 2 ? 28 : 39,
        boxWidth = [238, 315, 245, 379][i],
        boxHeight = [97, 82, 121, 108][i]
      const fitBox = i % 2 ? 'shrink' : 'height',
        label = 'P' + (100 + rows.length)
      const op = {
        op: 'text',
        name: label,
        x: 47,
        y: 46,
        font,
        size,
        text,
        color: '#f0e9cb',
        shape: 'box',
        boxWidth,
        boxHeight,
        everyLine,
        hyphenate: false,
      }
      if ([12, 13].includes(j))
        op.spans = [
          { start: 0, end: 5, size: size * 1.2, color: '#fe9956' },
          { start: 6, end: 8, size: size * 0.8, color: '#70ffff' },
        ]
      if (j === 2 || j === 5) op.align = i < 2 ? 'right' : 'center'
      if (j === 14)
        Object.assign(op, {
          leading: size * 1.35,
          spaceBefore: 6,
          spaceAfter: 7,
          startIndent: 10,
          endIndent: 13,
        })

      const id = edit(d, op)
      rows.push({ label, id, op, fitBox })
    }
  const seed = save(d)
  write(join(root, name + '-before.psd'), seed)
  const next = verifySaved(d, seed)
  for (const { id, fitBox } of rows) edit(next, { op: 'editText', id, fitBox })
  const fitted = save(next),
    reopened = verifySaved(next, fitted)
  for (const row of rows) {
    const { text } = locate(reopened, row.id).l
    assert.equal(paragraphMetrics(text).overflow, false, row.label)
    const b = text.boxBounds
    assert.equal(b[2], row.op.boxWidth)
    if (row.fitBox === 'shrink') assert.equal(b[3], row.op.boxHeight)
    else assert.equal(text.style.fontSize ?? text.styleRuns[1].style.fontSize, row.op.size)
    row.frame = b
    row.sizes = (text.styleRuns || [{ style: text.style }]).map(
      (r) => r.style.fontSize ?? text.style.fontSize,
    )
  }
  write(join(root, name + '.psd'), fitted)
  write(join(root, name + '.json'), JSON.stringify(rows, null, 2))
  console.log(name, rows.length, fitted.length)
}
