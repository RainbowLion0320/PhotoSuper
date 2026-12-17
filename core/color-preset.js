// Adobe additional formats AHU (v2) and ASV (v1). Preserve unused
// values and extensions when saving a previously loaded preset.
import { check, number } from './surface.js'
import { view } from './resources.js'
import { hueZones, rangeKeys, hueSpan } from './hue-range.js'
import { readSettings } from './adjustment-edit.js'

export const colorPresetTypes = { 'hue/saturation': 'ahu', 'selective color': 'asv' }
const colors = [...hueZones, 'whites', 'neutrals', 'blacks']
const hsl = ['hue', 'saturation', 'lightness']
function colorRows(type, raw) {
  const rows = new Map(),
    settings = {}
  const hue = type === 'ahu'
  check(hue || type === 'asv', '未知颜色预设')
  check(
    raw instanceof Uint8Array && raw.length >= (hue ? 100 : 84) && raw.length <= 65536,
    '颜色预设数据不完整或过大',
  )
  const v = view(raw)
  check(v.getUint16(0) === (hue ? 2 : 1), '预设版本不支持')
  function row(zone, p, keys) {
    const values = keys.map((k, i) => {
      let n = v.getInt16(p + 2 * i)
      if (k === 'hue') {
        number(n, -180, 180, true)
        if (zone === 'colorization' && n < 0) n += 360
      } else if (hue && rangeKeys.includes(k)) number(n, 0, 359, true)
      else number(n, k === 'saturation' && zone === 'colorization' ? 0 : -100, 100, true)
      settings[zone + '.' + k] = n
      return n
    })
    if (keys.length === 7) hueSpan(values.slice(0, 4))
    rows.set(zone, values)
  }
  if (hue) {
    settings.colorize = !!number(raw[2], 0, 1, true)
    row('colorization', 4, hsl)
    row('master', 10, hsl)
    hueZones.forEach((k, i) => row(k, 16 + i * 14, [...rangeKeys, ...hsl]))
  } else {
    settings.mode = number(v.getUint16(2), 0, 1, true) ? 'absolute' : 'relative'
    colors.forEach((k, i) => row(k, 12 + i * 8, ['c', 'm', 'y', 'k']))
  }
  return {
    type,
    rows,
    original: raw,
    parameters: { kind: hue ? 'hue/saturation' : 'selective color', settings },
  }
}
export const readColorPreset = (bytes, type) => colorRows(type, bytes)
export function colorPreset(a, original) {
  const type = colorPresetTypes[a?.type]
  check(type, '请选择色相或可选颜色调整图层')
  const settings = readSettings(a)
  const bytes = original ? new Uint8Array(original) : new Uint8Array(type === 'ahu' ? 100 : 84)
  check(bytes.length >= (type === 'ahu' ? 100 : 84) && bytes.length <= 65536, '原颜色预设长度无效')
  const v = view(bytes)
  function put(zone, p, keys) {
    keys.forEach((k, i) => {
      let x = settings[zone + '.' + k]
      if (k === 'hue' && zone === 'colorization') {
        if (x > 180) x -= 360
        if (x === 180 && v.getInt16(p) === -180) x = -180
      }
      v.setInt16(p + i * 2, number(x, -32768, 32767, true))
    })
  }
  if (type === 'ahu') {
    v.setUint16(0, 2)
    bytes[2] = +!!settings.colorize
    put('colorization', 4, hsl)
    put('master', 10, hsl)
    hueZones.forEach((k, i) => put(k, 16 + i * 14, [...rangeKeys, ...hsl]))
  } else {
    v.setUint16(0, 1)
    v.setUint16(2, +(settings.mode === 'absolute'))
    colors.forEach((k, i) => put(k, 12 + i * 8, ['c', 'm', 'y', 'k']))
  }
  return colorRows(type, bytes)
}
