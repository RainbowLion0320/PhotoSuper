// All lookup inputs must be supplied as data. A PSD name, XML reference
// or descriptive path is never a source of bytes.
import { check } from './surface.js'
import { colorTransform, labD50 } from './color-engine.js'
import { lookupProfile, fallbackProfile, renderProfile } from './color-profile.js'
import { processGrid } from './lut-icc.js'
import { cubeTable, discreet, cineSpace, spi1d, spi3d, spiMatrix } from './lut-lines.js'
import { iridasLook, colorDecision } from './lut-xml.js'

const formats = {
  cube: cubeTable,
  itx: cubeTable,
  '3dl': discreet,
  csp: cineSpace,
  look: iridasLook,
  spi1d,
  spi3d,
  spimtx: spiMatrix,
  cc: colorDecision,
  ccc: colorDecision,
  cdl: colorDecision,
}
export const lookupFormats = [...Object.keys(formats), 'icc', 'icm']
export const lookupLimit = 96 * 1024 * 1024
export function parseCube(text) {
  check(typeof text === 'string' && text.length <= lookupLimit, 'CUBE 数据无效或超过限制')
  return cubeTable(text.replace(/\0+$/, '')).apply
}
export function orderedLookup(apply, { dataOrder = 'rgb', tableOrder = 'bgr' } = {}) {
  check(['rgb', 'bgr'].includes(dataOrder) && ['rgb', 'bgr'].includes(tableOrder), '通道顺序应为 RGB 或 BGR')
  if (dataOrder === 'rgb' && tableOrder === 'bgr') return apply
  return (out, r, g, b) => {
    if (tableOrder === 'rgb') apply(out, b, g, r)
    else apply(out, r, g, b)
    if (dataOrder === 'bgr') {
      const x = out[0]
      out[0] = out[2]
      out[2] = x
    }
  }
}
export function lookupICC(bytes, doc = {}, options = {}) {
  const profile = lookupProfile(bytes),
    link = profile.device === 'link'
  const mode = doc.mode ?? (link ? profile.mode : 'RGB')
  check(!link || profile.mode === mode, '设备链接的通道与文档不匹配，需要 ' + profile.mode)
  const source = renderProfile(doc)
  const workspace =
    mode === 'Lab'
      ? labD50
      : source?.mode === mode && !doc.profileIssue
        ? source
        : fallbackProfile(mode)
  check(workspace, '不支持当前文档的 ICC 查找模式')
  const grid = processGrid(profile)
  if (grid) return { kind: 'deviceLinkProfile', mode, channels: 4, title: profile.name, apply: grid }
  const linear = !link && doc.depth === 32
  const { pixel } = colorTransform(workspace, workspace, {
    lookup: profile,
    bytes: 4,
    linearIn: linear,
    linearOut: linear,
    intent: options.intent,
  })
  // Public LUT samples use unit coordinates, in ICC channel order (including
  // C, M, Y, K ink coverage, and ICC L/100, (a+128)/255, (b+128)/255).
  const apply =
    mode === 'Lab'
      ? (out, l, a, b) => {
          pixel(l * 100, a * 255 - 128, b * 255 - 128, 0, out)
          out[0] /= 100
          out[1] = (out[1] + 128) / 255
          out[2] = (out[2] + 128) / 255
        }
      : mode === 'CMYK'
        ? (out, c, m, y, k) => {
            pixel(c * 100, m * 100, y * 100, k * 100, out)
            for (let i = 0; i < 4; i++) out[i] /= 100
          }
        : mode === 'Grayscale'
          ? (out, r) => {
              pixel(r, 0, 0, 0, out)
              out[2] = out[1] = out[0]
            }
          : (out, r, g, b) => pixel(r, g, b, 0, out)
  return {
    kind: link ? 'deviceLinkProfile' : 'abstractProfile',
    mode,
    channels: workspace.channels,
    title: profile.name,
    apply,
  }
}
export function readLookup(bytes, name, settings = {}, doc) {
  check(bytes instanceof Uint8Array && bytes.length && bytes.length <= lookupLimit, '查找表为空或超过 96 MiB')
  check(typeof name === 'string', '缺少查找表格式')
  const format = name.toLowerCase().split('.').at(-1)
  check(lookupFormats.includes(format), '未知的查找表扩展名')
  if (settings.dataOrder !== undefined || settings.tableOrder !== undefined)
    check(format === 'cube' || format === 'itx', '仅 CUBE 可以指定数据和表格顺序')
  if (settings.bits !== undefined) check(format === '3dl', '位深覆盖仅适用于 3DL')
  if (settings.index !== undefined || settings.cccid !== undefined || settings.clamp !== undefined) {
    check(['cc', 'ccc', 'cdl'].includes(format), '条目与限幅仅适用于 ASC CDL 清单')
    check(settings.index === undefined || settings.cccid === undefined, '清单序号和 ID 只能指定一个')
    if (settings.cccid !== undefined) check(typeof settings.cccid === 'string', '清单 ID 应为字符串')
    if (settings.clamp !== undefined) check(typeof settings.clamp === 'boolean', '限幅需要布尔值')
  }
  if (settings.interpolation !== undefined)
    check(
      ['linear', 'tetrahedral', 'nearest'].includes(settings.interpolation) &&
        !['icc', 'icm'].includes(format),
      '不支持的 LUT 插值',
    )
  if (format === 'icc' || format === 'icm') return { format, ...lookupICC(bytes, doc, settings) }
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8'
  const text = new TextDecoder(encoding).decode(bytes).replace(/\0+$/, '')
  const table = formats[format](text, settings)
  if (settings.interpolation !== undefined && settings.interpolation !== 'linear')
    check(table.shape, '非三维查找表只支持常规计算')
  return { format, mode: 'RGB', channels: 3, ...table, apply: orderedLookup(table.apply, settings) }
}
export function rgbLookup(a, tetrahedral = !!a.profile?.length) {
  const format = a.lutFormat || a.lut3DFileName?.split('.').at(-1)?.toLowerCase() || 'cube'
  const settings = format === 'cube' ? { dataOrder: a.dataOrder, tableOrder: a.tableOrder } : {}
  if (tetrahedral) settings.interpolation = 'tetrahedral'
  return readLookup(a.lut3DFileData, format, settings)
}
export function embeddedLookup(a, doc, native = false) {
  check(a?.type === 'color lookup', '需要颜色查找调整图层')
  if ((a.lookupType === '3dlut' || !a.lookupType) && a.lut3DFileData?.length) {
    // Photoshop renders the native ICC cache for process colors. Keep the
    // source RGB table independent so it can be extracted and reordered.
    if (native && a.profile?.length && (doc?.mode === 'CMYK' || doc?.mode === 'Lab')) {
      try {
        return readLookup(a.profile, 'icc', {}, doc)
      } catch {
        // Older files can carry an RGB-only cache in a non-RGB document.
      }
    }
    try {
      return rgbLookup(a)
    } catch (err) {
      if (!a.profile?.length) throw err
    }
  }
  check(a.profile?.length, '颜色查找调整图层缺少嵌入的查找表或 ICC 数据')
  return readLookup(a.profile, 'icc', {}, doc)
}
