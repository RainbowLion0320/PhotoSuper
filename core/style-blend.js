// ASL blendOptions live outside Lefx, and use Photoshop Action Manager
// identifiers even when the PSD layer uses compact numeric flags.
import { BlnM } from 'ag-psd/dist/descriptor.js'
import { withEnums } from './psd-enums.js'
import { check, number } from './surface.js'
import { be32, signature, unicode } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { descriptorField as field, float64 } from './descriptor-bytes.js'
import { advancedSettings, blendRange, channelNumber, knockoutNames } from './layer-options.js'

export const stringID = (id) => join([be32(id.length === 4 ? 0 : id.length), signature(id)])
export const objectBytes = (type, items) => join([unicode(''), stringID(type), be32(items.length), ...items])
export const enumField = (key, type, value) => field(key, 'enum', join([stringID(type), stringID(value)]))
export const numberField = (key, n) => field(key, 'long', be32(n))

const bools = {
  blendClipped: 'blendClippedElements',
  blendInterior: 'blendInteriorElements',
  transparencyShapesLayer: 'transparencyShapesLayer',
  layerMaskAsGlobalMask: 'layerMaskAsGlobalMask',
  vectorMaskAsGlobalMask: 'vectorMaskAsGlobalMask',
}
const source = ['SrcB', 'Srcl', 'SrcW', 'Srcm'],
  underlying = ['DstB', 'Dstl', 'DstW', 'Dstt']
const channels = {
  RGB: ['Rd  ', 'Grn ', 'Bl  '],
  CMYK: ['Cyn ', 'Mgnt', 'Ylw ', 'Blck'],
  Lab: ['Lght', 'A   ', 'B   '],
  Grayscale: ['Gry '],
  Duotone: ['Dtn '],
}
const trimID = (v) => v?.slice(v.indexOf('.') + 1)
const list = (key, values) => field(key, 'VlLs', join([be32(values.length), ...values]))
function channelIndex(mode, id) {
  const k = channels[mode]?.indexOf(trimID(id))
  check(k >= 0, '样式混合通道与颜色模式不匹配')
  return k
}
export function readBlend(data, mode) {
  if (!data) return
  const out = {}
  for (const k of ['Opct', 'fillOpacity'])
    if (data[k] != null) {
      const v = data[k]
      check(v.units === 'Percent', '混合透明度单位异常')
      out[k === 'Opct' ? 'opacity' : k] = number(v.value, 0, 100) / 100
    }
  if (data['Md  ']) out.blendMode = withEnums(() => BlnM.decode(data['Md  ']))
  if (data.knockout) out.knockout = trimID(data.knockout) === 'None' ? 'none' : trimID(data.knockout)
  for (const [k, prop] of Object.entries(bools)) if (data[k] != null) out[prop] = data[k]
  if (data.channelRestrictions)
    out.excludeChannels = data.channelRestrictions.map((id) => channelIndex(mode, id))
  if (data.Blnd?.length)
    out.blendIf = data.Blnd.map((b) => {
      const id = b.Chnl?.[0]
      const channel = !id || (trimID(id) === 'Gry ' && mode !== 'Grayscale') ? 0 : 1 + channelIndex(mode, id)
      const values = (keys) => keys.map((k) => number(b[k], 0, 255, true))
      return { channel, source: values(source), underlying: values(underlying) }
    })
  return out
}
export function layerBlend(doc, l) {
  const out = {
    opacity: l.opacity ?? 1,
    fillOpacity: l.fillOpacity ?? 1,
    blendMode: l.blendMode ?? 'normal',
    knockout: knockoutNames[l.knockoutDepth ?? Number(!!l.knockout)] ?? 'none',
    blendClippedElements: l.blendClippendElements !== false,
    blendInteriorElements: !!l.blendInteriorElements,
    transparencyShapesLayer: l.transparencyShapesLayer !== false,
    layerMaskAsGlobalMask: !!l.layerMaskAsGlobalMask,
    vectorMaskAsGlobalMask: !!l.vectorMaskAsGlobalMask,
    excludeChannels: l.channelBlendingRestrictions ?? [],
  }
  if (l.blendingRanges)
    out.blendIf = Array.from({ length: channelNumber(doc.mode) + 1 }, (_, channel) => ({
      channel,
      ...blendRange(l, channel),
    }))
  return out
}
export function writeBlend(v, mode) {
  const items = []
  for (const prop of ['opacity', 'fillOpacity'])
    if (v[prop] != null)
      items.push(
        field(prop === 'opacity' ? 'Opct' : prop, 'UntF', join([signature('#Prc'), float64(100 * v[prop])])),
      )
  if (v.blendMode) items.push(enumField('Md  ', 'BlnM', trimID(BlnM.encode(v.blendMode))))
  if (v.knockout) items.push(enumField('knockout', 'knockout', v.knockout === 'none' ? 'None' : v.knockout))
  for (const [k, prop] of Object.entries(bools))
    if (v[prop] != null) items.push(field(k, 'bool', Uint8Array.of(+v[prop])))
  const code = (n) => {
    const id = channels[mode]?.[n]
    check(id, '无法编码混合通道')
    return id
  }
  if (v.excludeChannels)
    items.push(
      list(
        'channelRestrictions',
        v.excludeChannels.map((n) => join([signature('enum'), stringID('Chnl'), stringID(code(n))])),
      ),
    )
  if (v.blendIf)
    items.push(
      list(
        'Blnd',
        v.blendIf.map((row) => {
          const range = []
          if (row.channel > 0)
            range.push(
              field(
                'Chnl',
                'obj ',
                join([
                  be32(1),
                  signature('Enmr'),
                  unicode(''),
                  stringID('Chnl'),
                  stringID('Chnl'),
                  stringID(code(row.channel - 1)),
                ]),
              ),
            )
          source.forEach((key, i) => range.push(numberField(key, row.source[i])))
          underlying.forEach((key, i) => range.push(numberField(key, row.underlying[i])))
          return join([signature('Objc'), objectBytes('Blnd', range)])
        }),
      ),
    )
  return objectBytes('blendOptions', items)
}
export function applyBlend(d, l, entry, { mark, command }) {
  const mix = entry.blend
  if (!mix) return
  if ((mix.excludeChannels?.length || mix.blendIf?.some((v) => v.channel)) && entry.mode !== d.mode)
    throw Error('图层样式与当前文档的混合通道不同。请取消应用混合选项。')
  const { opacity, fillOpacity, blendMode } = mix
  if (opacity != null || fillOpacity != null || blendMode != null)
    command(d, { op: 'set', id: l.id, opacity, fillOpacity, blendMode })
  advancedSettings(d, l, mix, mark)
}
