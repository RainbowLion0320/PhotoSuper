// Read only the baked data and ASC colour values. Shaders, media links
// and metadata cannot trigger code execution or any resource access.
import { SaxesParser } from 'saxes'
import { clamp01 } from './blend.js'
import { check, number } from './surface.js'
import { axes, lutTable } from './lut-grid.js'
import { nums } from './lut-lines.js'

const local = (s) => s.split(':').at(-1)
function parseXml(text, open, close) {
  const p = new SaxesParser(),
    stack = []
  let count = 0
  p.on('doctype', () => {
    throw Error('查找表拒绝 XML 文档类型定义')
  })
  p.on('opentag', (tag) => {
    check(++count <= 100000 && stack.length < 80, 'XML 查找表结构过大')
    const name = local(tag.name)
    open(stack, name, tag.attributes)
    stack.push({ name, text: '' })
  })
  const accept = (t) => {
    if (stack.length) stack.at(-1).text += t
  }
  p.on('text', accept)
  p.on('cdata', accept)
  p.on('closetag', () => {
    const { name, text } = stack.pop()
    close(stack, name, text.trim())
  })
  p.write(text).close()
}
export function iridasLook(text, settings = {}) {
  let n,
    encoded,
    seen = false
  parseXml(
    text,
    (stack, name) => {
      if (!stack.length) check(name === 'look', 'LOOK 文件头无效')
      if (stack.at(-1)?.name === 'mask') throw Error('LOOK 含局部蒙版，无法用全局查找表表示')
      if (stack.length === 1 && name === 'LUT') {
        check(!seen, 'LOOK 包含多个查找表')
        seen = true
      }
    },
    (stack, k, s) => {
      if (k === 'mask') check(!s, 'LOOK 含局部蒙版')
      if (stack.length !== 2 || stack.at(-1).name !== 'LUT') return
      if (k === 'size') {
        check(!n, 'LOOK 重复尺寸')
        n = number(Number(s.replace(/"/g, '')), 2, 256, true)
      } else if (k === 'data') {
        check(!encoded, 'LOOK 重复数据')
        encoded = s.replace(/[\s"]/g, '')
      }
    },
  )
  check(n && encoded?.length === n ** 3 * 24 && /^[0-9a-f]+$/i.test(encoded), 'LOOK 数值格式或长度错误')
  const raw = new Uint8Array(encoded.length / 2)
  for (let i = 0; i < raw.length; i++) raw[i] = parseInt(encoded.slice(i * 2, i * 2 + 2), 16)
  const v = new DataView(raw.buffer),
    data = new Float32Array(raw.buffer)
  for (let i = 0; i < data.length; i++) {
    const x = v.getFloat32(i * 4, true)
    check(Number.isFinite(x) && Math.abs(x) < 1e20, 'LOOK 存在无效浮点数')
    data[i] = x
  }
  return lutTable({ shape: axes(n), data }, settings)
}
const cdlFields = ['Slope', 'Offset', 'Power', 'Saturation']
export function colorDecision(text, settings = {}) {
  const entries = [],
    ignored = new Set()
  let entry
  parseXml(
    text,
    (stack, name, attrs) => {
      if (!stack.length)
        check(
          ['ColorCorrection', 'ColorDecisionList', 'ColorCorrectionCollection'].includes(name),
          'ASC CDL 文件头无效',
        )
      if (name === 'ColorCorrection') {
        check(!entry && entries.length < 4096, '调色清单层次或长度无效')
        entry = { id: (attrs.id || '').slice(0, 256) }
      }
    },
    (stack, name, s) => {
      if (!entry) return
      if (cdlFields.includes(name)) {
        const parent = stack.at(-1)?.name
        if (
          parent?.toLowerCase() !== (name === 'Saturation' ? 'satnode' : 'sopnode') ||
          stack.at(-2)?.name !== 'ColorCorrection'
        ) {
          ignored.add(parent?.slice(0, 64))
          return
        }
        check(!entry[name], '调色清单包含重复的 ' + name)
        entry[name] = nums(s, name === 'Saturation' ? 1 : 3)
      }
      if (name === 'ColorCorrection') {
        const { Slope, Offset, Power, Saturation } = entry
        check((Slope && Offset && Power) || (!Slope && !Offset && !Power && Saturation), 'ASC CDL 缺少参数')
        if (Slope) check(Slope.every((v) => v >= 0) && Power.every((v) => v > 0), 'ASC CDL 斜率或幂无效')
        if (Saturation) check(Saturation[0] >= 0, 'ASC CDL 饱和度无效')
        entries.push(entry)
        entry = undefined
      }
    },
  )
  check(entries.length, '调色清单无内嵌条目')
  const cccid = settings.cccid,
    index = cccid === undefined ? (settings.index ?? 0) : entries.findIndex((v) => v.id === cccid)
  check(entries[index] && Number.isInteger(index), '找不到指定的 ASC CDL 条目')
  if (cccid !== undefined)
    check(entries.filter((v) => v.id === cccid).length === 1, '调色清单 ID 重复，请以序号选择')
  const { Slope = axes(1), Offset = axes(0), Power = axes(1), Saturation = [1], id } = entries[index]
  const titles = entries.map((e, i) => e.id || String(i)),
    sat = Saturation[0],
    clip = !!settings.clamp
  const value = (x, i) => {
    const v = Slope[i] * x + Offset[i]
    return clip ? clamp01(v) ** Power[i] : v < 0 ? v : v ** Power[i]
  }
  return {
    kind: 'cdl',
    title: id,
    titles,
    index,
    clamp: clip,
    ignored: [...ignored],
    apply(out, r, g, b) {
      const x = value(r, 0),
        y = value(g, 1),
        z = value(b, 2),
        L = (x * 0.2126 + y * 0.7152 + z * 0.0722) * (1 - sat)
      out[0] = x * sat + L
      out[1] = y * sat + L
      out[2] = z * sat + L
      if (clip) for (let i = 0; i < 3; i++) out[i] = clamp01(out[i])
    },
  }
}
