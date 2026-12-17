// This probe has a fixed list of files. Never resolve a file or link supplied
// in a Photoshop descriptor, or execute scripts in the returned directory.
import { openDocument } from './document.js'
import { readDescriptor } from './descriptor-bytes.js'
import { scanPSD } from './preserve.js'
import { check } from './surface.js'
import { view } from './resources.js'
import { adler } from './interop.js'
import { renderStack } from './stack-statistics.js'
import { stackClasses } from './atn-dictionary.js'

function descriptors(bytes, scan) {
  const fields = []
  const add = (prefix, items) => {
    for (const t of items.slice(0, 80)) {
      if (fields.length >= 128) break
      const key = prefix + t.key.slice(0, 64)
      const sample = { key, type: t.type, bytes: t.payload.length, adler: adler(t.payload) }
      if (t.type === 'long') sample.value = view(t.payload).getInt32(0)
      if (t.type === 'bool') sample.value = !!t.payload[0]
      if (['type', 'GlbC'].includes(t.type) && t.payload.length >= 12) {
        const offset = 4 + 4 * view(t.payload).getUint32(0)
        if (offset + 8 === t.payload.length && view(t.payload).getUint32(offset) === 0)
          sample.value = String.fromCharCode(...t.payload.subarray(offset + 4))
      }
      fields.push(sample)
      if (t.child && key.length < 180) add(key + '.', t.child.items)
    }
  }
  const record = scan.records.find((r) => r.keys.includes('SoLd') || r.keys.includes('SoLE'))
  if (!record) return
  const t = record.blocks.find((b) => b.key === 'SoLd' || b.key === 'SoLE')
  add('', readDescriptor(bytes.subarray(t.data, t.data + t.length), 8).items)
  return { keys: record.keys.slice(0, 100), fields }
}
const rgb = (canvas) => Array.from(canvas.getContext('2d').getImageData(20, 40, 1, 1).data).slice(0, 3)
const clampMessage = (v) => String(v || '').slice(0, 160)
export async function compareStackControls(raw, load) {
  const rows = []
  const facts = { samples: 0, withinOne: 0, rows }
  if (raw?.error) facts.error = clampMessage(raw.error.message)
  let source, base
  for (const code of ['source', 'plain', ...Object.keys(stackClasses), 'none']) {
    const mode = stackClasses[code]
    const row = { code, mode }
    rows.push(row)
    try {
      const meta =
        Array.isArray(raw?.files) && raw.files.length <= 14 && raw.files.find((r) => r?.code === code)
      const problem = Array.isArray(raw?.errors) && raw.errors.slice(0, 14).find((e) => e?.code === code)
      check(meta, clampMessage(problem?.error?.message) || '未生成')
      const data = await load('stack-controls/' + code + '.psd', 16 * 1024 * 1024)
      check(data.length === meta.length && adler(data) === meta.adler, '堆栈对照稿校验失败')
      const scan = scanPSD(data)
      check(
        scan.mode === 3 &&
          scan.depth === 8 &&
          scan.width === 96 &&
          scan.height === 80 &&
          scan.records.length <= 12,
        '堆栈测试稿格式不符',
      )
      const info = descriptors(data, scan)
      if (info) {
        if (code === 'plain') base = info
        row.keys = info.keys
        row.fields = info.fields.filter(
          (t) =>
            code === 'plain' ||
            t.key === 'Type' ||
            !base?.fields.some((f) => t.key === f.key && t.adler === f.adler),
        )
      }
      const doc = openDocument(data)
      if (code === 'source') {
        check(doc.layers.length === 7, '源稿图层数不符')
        source = doc
      }
      row.rgb = rgb(doc.composite)
      if (mode) {
        check(source, '对照源稿不可用')
        row.predicted = rgb(renderStack(source, { mode }).canvas)
        row.max = Math.max(...row.rgb.map((v, i) => Math.abs(v - row.predicted[i])))
        facts.samples++
        if (row.max <= 1) facts.withinOne++
      }
    } catch (e) {
      row.error = clampMessage(e.message)
    }
  }
  return facts
}
