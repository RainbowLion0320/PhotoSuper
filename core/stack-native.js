// Native Photoshop statistics are renderer settings on a placement, not
// attributes of the embedded photograph. Instances may share the same
// source bytes and display different statistics.
import info from 'ag-psd/dist/additionalInfo.js'
import { writeBytes } from 'ag-psd/dist/psdWriter.js'
import { check } from './surface.js'
import { stackClasses } from './atn-dictionary.js'
import { signature, unicode, view, be32 } from './resources.js'
import { concatBytes } from './channel-bytes.js'
import { descriptorField, patchDescriptor, readDescriptor } from './descriptor-bytes.js'

const byMode = new Map(Object.entries(stackClasses).map(([key, value]) => [value, key]))
const labels = {
  entr: '熵',
  kurt: '峰度',
  maxx: '最大值',
  avrg: '平均值',
  medn: '中间值',
  minn: '最小值',
  rang: '范围',
  skew: '偏度',
  stdv: '标准偏差',
  summ: '总和',
  vari: '方差',
}
export function nativeStatistic(settings) {
  return byMode.has(settings.mode) && (settings.gain ?? 1) === 1 && (settings.offset ?? 0) === 0
}
export function readNativeStack(bytes, record) {
  const blocks = record?.blocks.filter((b) => b.key === 'SoLd' || b.key === 'SoLE')
  if (blocks?.length !== 1) return
  const block = blocks[0]
  try {
    const desc = readDescriptor(bytes.subarray(block.data, block.end), 8)
    const event = desc.at('evid'),
      renderer = desc.at('Impr')
    if (
      desc.at('Type')?.type !== 'long' ||
      view(desc.at('Type').payload).getUint32(0) !== 3 ||
      event?.type !== 'long' ||
      renderer?.type !== 'Objc' ||
      renderer.child?.items.length !== 0
    )
      return
    if (['Impr', 'evid', 'Type'].some((key) => desc.items.filter((t) => t.key === key).length !== 1)) return
    const code = String.fromCharCode(...event.payload)
    if (!Object.hasOwn(stackClasses, code)) return
    const data = renderer.payload,
      v = view(data)
    const offset = 4 + 2 * v.getUint32(0)
    if (offset + 12 !== data.length || ![0, 4].includes(v.getUint32(offset))) return
    const id = String.fromCharCode(...data.subarray(offset + 4, offset + 8))
    if (id === code) return stackClasses[code]
  } catch {
    /* Unknown renderer data is kept with the original placement. */
  }
}
export function stackDescription(placement) {
  if (placement?.type !== 'image stack') return
  const mode = placement.stackMode
  return byMode.has(mode)
    ? { mode, storage: 'photoshop', gain: 1, offset: 0 }
    : { error: '此堆栈包含无法识别的原生渲染参数，已保留原始记录' }
}
export function recordStack(fields, p) {
  const code = byMode.get(p.stackMode)
  check(p.type === (code ? 'image stack' : 'raster'), '堆栈类型和渲染模式不一致')
  fields.set('Type', descriptorField('Type', 'long', be32(code ? 3 : 2)))
  if (!code) {
    for (const k of ['Nm  ', 'evid', 'Impr']) fields.set(k, null)
    return
  }
  const name = unicode(labels[code]),
    event = signature(code)
  fields.set('Nm  ', descriptorField('Nm  ', 'TEXT', name))
  fields.set('evid', descriptorField('evid', 'long', event))
  fields.set('Impr', descriptorField('Impr', 'Objc', concatBytes([name, be32(0), event, be32(0)])))
}

// ag-psd exposes Impr as a boolean. Enrich only our native placements
// immediately after the standard writer, before enclosing lengths are set.
// Existing Photoshop tags are patched separately in smart-record.js.
export function stackWriter(fn) {
  const handlers = ['SoLd', 'SoLE'].map((key) => info.infoHandlersMap[key])
  const original = handlers.map((h) => h.write)
  try {
    handlers.forEach((handler, i) => {
      handler.write = (w, l, ...args) => {
        const p = l.placedLayer
        if (!p?.stackMode) return original[i](w, l, ...args)
        const start = w.offset
        original[i](w, { ...l, placedLayer: { ...p, imported: false } }, ...args)
        const data = new Uint8Array(w.buffer, start, w.offset - start)
        const desc = readDescriptor(data, 8)
        const fields = new Map()
        recordStack(fields, p)
        const updated = patchDescriptor(desc, fields)
        w.offset = start + 8
        writeBytes(w, updated)
      }
    })
    return fn()
  } finally {
    handlers.forEach((h, i) => {
      h.write = original[i]
    })
  }
}
