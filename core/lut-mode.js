// Only replace the profile field inside clrL. Keep the source LUT bytes,
// filename, layer metadata, descriptor extensions and padding intact.
import info from 'ag-psd/dist/additionalInfo.js'
import { createReader } from 'ag-psd/dist/psdReader.js'
import { check } from './surface.js'
import { concatBytes as join } from './channel-bytes.js'
import { be32 } from './resources.js'
import {
  readDescriptor,
  patchDescriptor,
  descriptorField,
  replaceField,
  tagData,
} from './descriptor-bytes.js'
import { lookupCache } from './lut-edit.js'

export function modeLookupTail(bytes, r, dst) {
  const blocks = r.blocks.filter((b) => b.key === 'clrL')
  check(blocks.length === 1, '颜色查找图层含有重复记录，请先合并图层再转换')
  const b = blocks[0]
  const raw = bytes.subarray(b.data, b.data + b.length)
  const reader = createReader(raw.buffer, raw.byteOffset, raw.byteLength),
    layer = {}
  info.infoHandlersMap.clrL.read(reader, layer, () => raw.length - reader.offset)
  const a = layer.adjustment
  if (a.lookupType === 'deviceLinkProfile' && a.profile?.length) {
    const space = String.fromCharCode(...a.profile.subarray(16, 20)).trim()
    check(
      space === (dst.mode === 'Grayscale' ? 'GRAY' : dst.mode),
      '设备链接只能用于原颜色模式。请先合并图层，或改用带原表的颜色查找。',
    )
    return
  }
  if ((a.lookupType && a.lookupType !== '3dlut') || !a.lut3DFileData?.length) return
  const profile = lookupCache(a, dst)
  check(profile, '该查找表在目标颜色模式中无法生成兼容配置。请勾选合并图层后转换。')
  const desc = readDescriptor(raw, 2)
  const prev = desc.at('profile')
  check(!prev || prev.type === 'tdta', '颜色查找的 ICC 记录无法安全转换')
  const payload = join([be32(profile.length), profile])
  const field = prev ? replaceField(prev, payload) : descriptorField('profile', 'tdta', payload)
  const body = join([
    raw.subarray(0, 2),
    patchDescriptor(desc, new Map([['profile', field]])),
    raw.subarray(desc.end),
  ])
  const value = tagData('clrL', body, { large: b.large })
  return join([
    bytes.subarray(r.blend, r.blend + 12),
    be32(r.end - r.mask + value.length - (b.end - b.start)),
    bytes.subarray(r.mask, b.start),
    value,
    bytes.subarray(b.end, r.end),
  ])
}
