// Adobe Photoshop file formats, Additional File Formats:
// Curves (.ACV), Arbitrary Map (.AMP) and Levels (.ALV).
import { colorPresetTypes, colorPreset, readColorPreset } from './color-preset.js'
import { check } from './surface.js'
import { be16, view, signature } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import {
  levelKeys,
  levelDefaults,
  levelRecords,
  linearPoints,
  linearMap,
  readCurveRecords,
  writeCurveRecords,
} from './curve-record.js'
import { chartFor, chartIndex, singleTone, curveInput, byteMap } from './curve-edit.js'
import { makeAdjustment } from './adjustments.js'

export const toneLimit = 64 * 1024
export const toneTypes = ['.acv', '.amp', '.alv', '.ahu', '.asv']
export const fileType = (name) => name.toLowerCase().split('.').at(-1)
export function readTonePreset(bytes, name) {
  const type = fileType(name)
  check(bytes instanceof Uint8Array && bytes.length && bytes.length <= toneLimit, '调整预设为空或超过 64 KiB')
  if (type === 'ahu' || type === 'asv') return readColorPreset(bytes, type)
  const rows = new Map()
  let native
  if (type === 'acv') {
    const raw = readCurveRecords(bytes, true)
    check(raw.active.size && raw.active.size <= 64, '无有效曲线或通道过多')
    for (const [id, buf] of raw.active) {
      const v = view(buf)
      check(id < 64 && v.getUint16(0) <= 19, '曲线通道或控制点过多')
      const row = Array.from({ length: v.getUint16(0) }, (_, i) => [
        v.getUint16(4 * i + 4),
        v.getUint16(4 * i + 2),
      ])
      makeAdjustment('curves', row)
      rows.set(id, row)
    }
    native = raw
  } else if (type === 'alv') {
    const data = levelRecords(bytes)
    check(data.rows.length >= 29, 'ALV 文件缺少基本色阶记录')
    for (const [id, buf] of data.rows.entries()) {
      const v = view(buf)
      rows.set(
        id,
        levelKeys.map((_, i) => v.getInt16(i * 2) / (i === 4 ? 100 : 1)),
      )
    }
  } else if (type === 'amp') {
    check(bytes.length % 256 === 0 && bytes.length <= 64 * 256, 'AMP 需要完整的 256 字节通道表')
    const skip = bytes.length === 3 * 256 ? 1 : 0
    for (let p = 0; p < bytes.length; p += 256)
      rows.set(p / 256 + skip, Array.from(bytes.subarray(p, p + 256)))
  } else check(false, '请选择 ACV、AMP、ALV、AHU 或 ASV 预设')
  return { type, rows, native, original: bytes }
}
const pointsRow = (pts) => {
  makeAdjustment('curves', pts)
  return join([be16(pts.length), ...pts.flatMap(([x, y]) => [be16(y), be16(x)])])
}
const levelsRow = (values) => join(values.map((n, i) => be16(Math.round(n * (i === 4 ? 100 : 1)))))
export function writeTonePreset(preset) {
  const { type, rows, native, original } = preset
  if (type === 'ahu' || type === 'asv') return new Uint8Array(readColorPreset(original, type).original)
  check(
    rows.size > 0 &&
      rows.size <= 256 &&
      [...rows.keys()].every((k) => Number.isInteger(k) && k >= 0 && k < 256),
    '预设通道超出范围',
  )
  if (type === 'acv') {
    const encoded = new Map([...rows].map(([k, v]) => [k, pointsRow(v)]))
    if (!native) return writeCurveRecords({ rows: encoded }, true)
    const basic = new Map(native.rows),
      extra = native.extra && new Map(native.extra)
    for (const [id, raw] of encoded) {
      if (extra?.has(id)) extra.set(id, raw)
      else basic.set(id, raw)
    }
    return writeCurveRecords({ ...native, rows: basic, extra }, true)
  }
  if (type === 'amp') {
    const start = rows.size === 3 && [1, 2, 3].every((i) => rows.has(i)) ? 1 : 0
    check(rows.size <= 64 && (start === 1 || rows.size !== 3), '三张 AMP 表依次表示红、绿、蓝通道')
    return join(Array.from({ length: rows.size }, (_, i) => Uint8Array.from(byteMap(rows.get(i + start)))))
  }
  check(type === 'alv', '不支持的色调文件')
  if (original) {
    const out = new Uint8Array(original)
    const entries = levelRecords(out).rows
    for (const [id, row] of rows) {
      check(entries[id], '色阶记录缺失')
      entries[id].set(levelsRow(row))
    }
    return out
  }
  const count = Math.max(62, ...Array.from(rows.keys(), (k) => k + 1))
  const parts = [be16(2)]
  for (let i = 0; i < count; i++) {
    if (i === 29) parts.push(signature('Lvls'), be16(3), be16(count))
    parts.push(levelsRow(rows.get(i) ?? (i === 27 || i === 28 ? [0, 0, 0, 0, 0] : levelDefaults)))
  }
  return join(parts)
}

function grayTable(preset) {
  const { rows, type } = preset
  if (type === 'amp' && rows.size === 3 && !rows.has(0)) {
    return rows.get(1).map((r, i) => Math.round(0.299 * r + 0.587 * rows.get(2)[i] + 0.114 * rows.get(3)[i]))
  }
  return rows.get(0)
}
const identity = (type) =>
  type === 'amp' ? linearMap() : type === 'alv' ? levelDefaults.slice() : linearPoints.map((p) => [...p])
export function presetInputs(preset, mode, channel) {
  if (preset.parameters) {
    check(channel === undefined, '颜色调整预设应用到整个调整图层')
    return { kind: preset.parameters.kind, settings: { ...preset.parameters.settings } }
  }
  const { type, rows } = preset,
    keys = Object.keys(chartFor(mode))
  if (channel) check(keys.includes(channel), '预设目标通道不适用于当前文档')
  const result =
    type === 'alv'
      ? { kind: 'levels', settings: {} }
      : type === 'amp'
        ? { kind: 'curves', curveMode: 'pencil', maps: {} }
        : { kind: 'curves', curveMode: 'points', curves: {} }
  const one = channel || singleTone(mode)
  for (const key of channel ? [channel] : keys) {
    const index = chartIndex(mode, key)
    const row = (one ? grayTable(preset) : rows.get(index)) ?? identity(type)
    if (type === 'alv') {
      check(
        row.slice(0, 4).every((v) => v >= 0 && v <= 255) &&
          row[1] > row[0] &&
          row[4] >= 0.01 &&
          row[4] <= 9.99,
        '色阶文件的输入、输出或中间调超出范围',
      )
      for (const [j, k] of levelKeys.entries()) result.settings[key + '.' + k] = row[j]
    } else if (type === 'amp') result.maps[key] = row.slice()
    else result.curves[key] = row.map((p) => [...p])
  }
  if (mode === 'Lab' && !channel && rows.size === 1 && rows.has(0)) {
    // A master alone has no Lab composite. Use it for lightness.
    return presetInputs(preset, mode, 'lightness')
  }
  return result
}
export function tonePreset(a, mode, channel, original) {
  if (Object.hasOwn(colorPresetTypes, a?.type)) {
    check(channel === undefined, '颜色调整预设包含全部颜色范围')
    return colorPreset(a, original)
  }
  check(['curves', 'levels'].includes(a?.type), '请选择一个色阶或曲线图层')
  const type = a.type === 'levels' ? 'alv' : a.values ? 'amp' : 'acv'
  const labels = chartFor(mode),
    rows = new Map()
  if (channel) check(Object.hasOwn(labels, channel), '需要当前模式的通道')
  const one = channel || singleTone(mode)
  for (const key of channel ? [channel] : Object.keys(labels)) {
    const i = chartIndex(mode, key, a)
    const row =
      type === 'alv'
        ? levelKeys.map((k, j) => a.channels?.[i]?.[k] ?? levelDefaults[j])
        : curveInput(a, mode, key)
    rows.set(one ? 0 : i, row)
  }
  if (!one && type === 'acv') {
    for (let i = 0; i < 5; i++) if (!rows.has(i)) rows.set(i, identity(type))
  }
  if (type === 'amp' && !rows.has(0)) rows.set(0, identity(type))
  return { type, rows }
}
export function applyTonePreset(o, preset, mode) {
  check(
    !o.points && !o.maps && !o.curves && !o.curveMode && !o.auto && !o.settings,
    '使用预设时，请将其他调整参数放在下一步 editAdjustment',
  )
  const settings = presetInputs(preset, mode, o.channel)
  check(settings.kind === o.kind, '预设与调整图层类型不一致')
  const { library, channel, ...base } = o
  return { ...base, ...settings }
}
