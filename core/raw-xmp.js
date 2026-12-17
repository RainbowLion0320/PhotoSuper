import { SaxesParser } from 'saxes'
import { check } from './surface.js'
import { rawAdjustments, rawColors, rawChanges, rawSettings, validateRaw, zoneNames } from './raw-options.js'

const crs = 'http://ns.adobe.com/camera-raw-settings/1.0/'
const rdf = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#'
const extra = 'urn:photosuper:develop:1'
const skip = new Set(
  'Version ProcessVersion CameraProfile HasSettings AlreadyApplied SupportsColor SupportsMonochrome PresetType UUID Name Group Description Cluster SupportsAmount RequiresRGBTables CompatibleVersion CameraModelRestriction Copyright HasCrop ToneCurveName2012 ToneCurveName CropConstrainToWarp'.split(
    ' ',
  ),
)
const upper = (k) => k.charAt(0).toUpperCase() + k.slice(1)
const tags = Object.fromEntries(Object.entries(rawAdjustments).map(([k, v]) => [v[5], k]))
const mixers = { HueAdjustment: 'hue', SaturationAdjustment: 'saturation', LuminanceAdjustment: 'luminance' }
const pointKeys = {
  ToneCurvePV2012: 'composite',
  ToneCurvePV2012Red: 'red',
  ToneCurvePV2012Green: 'green',
  ToneCurvePV2012Blue: 'blue',
}
const grading = {
  SplitToningShadowHue: ['shadows', 'hue'],
  SplitToningShadowSaturation: ['shadows', 'saturation'],
  SplitToningHighlightHue: ['highlights', 'hue'],
  SplitToningHighlightSaturation: ['highlights', 'saturation'],
}
for (const k of Object.keys(zoneNames)) {
  const name = { shadows: 'Shadow', highlights: 'Highlight', midtones: 'Midtone', global: 'Global' }[k]
  for (const [field, tail] of [
    ['hue', 'Hue'],
    ['saturation', 'Sat'],
    ['luminance', 'Lum'],
  ]) {
    if (['shadows', 'highlights'].includes(k) && field !== 'luminance') continue
    grading['ColorGrade' + name + tail] = [k, field]
  }
}
const escape = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const yes = (x) => /^(1|true|yes)$/i.test(x)
function numeric(value, tag) {
  const n = Number(value)
  check(value !== '' && Number.isFinite(n), 'XMP ' + tag + ' 数值无效')
  return n
}
const cap = 4 * 1024 * 1024
function readFields(bytes) {
  check(
    (typeof bytes === 'string' || bytes instanceof Uint8Array) && bytes.length <= cap,
    '显影 XMP 不能超过 4 MiB',
  )
  const xml = typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const simple = new Map(),
    points = new Map(),
    stack = []
  let custom,
    entries = 0
  function take(uri, local, text) {
    if (uri === extra && local === 'Recipe') {
      check(!custom, 'XMP 含有多份 PhotoSuper 显影设置')
      custom = validateRaw(JSON.parse(text))
    } else if (uri === crs && text.length) {
      check(!simple.has(local) || simple.get(local) === text, 'XMP 含有互相冲突的 ' + local)
      simple.set(local, text)
    }
  }
  const p = new SaxesParser({ xmlns: true })
  p.on('doctype', () => {
    throw Error('显影预设不支持文档类型声明')
  })
  p.on('opentag', (t) => {
    check(stack.length < 36 && ++entries < 50000, '显影预设嵌套或元素过多')
    const parent = stack.at(-1)
    if (parent) parent.hasChildren = true
    stack.push({ uri: t.uri, local: t.local, text: '' })
    if (t.uri === rdf && t.local === 'Description' && !stack.slice(0, -1).some((x) => x.uri === crs)) {
      for (const a of Object.values(t.attributes)) take(a.uri, a.local, a.value.trim())
    }
  })
  const append = (s) => {
    if (stack.length) stack.at(-1).text += s
  }
  p.on('text', append)
  p.on('cdata', append)
  p.on('closetag', () => {
    const t = stack.pop(),
      v = t.text.trim()
    const parent = stack.at(-1)
    if (t.uri === rdf && t.local === 'li' && parent?.uri === rdf && parent.local === 'Seq') {
      const curve = stack.at(-2)
      if (
        curve?.uri === crs &&
        Object.hasOwn(pointKeys, curve.local) &&
        !stack.slice(0, -2).some((x) => x.uri === crs)
      ) {
        const nums = v.split(',').map((x) => numeric(x.trim(), curve.local))
        check(nums.length === 2, 'XMP 曲线坐标无效')
        if (!points.has(curve.local)) points.set(curve.local, [])
        points.get(curve.local).push(nums)
      }
    } else if (parent?.uri === rdf && parent.local === 'Description' && !stack.some((x) => x.uri === crs)) {
      if (!t.hasChildren) take(t.uri, t.local, v)
      else if (t.uri === crs && !Object.hasOwn(pointKeys, t.local) && !skip.has(t.local))
        simple.set(t.local, '')
    }
  })
  p.write(xml.replace(/\0+$/, '')).close()
  return { custom, simple, points }
}
export function readRawXmp(bytes) {
  const { custom, simple, points } = readFields(bytes)
  const settings = { ...custom },
    ignored = []
  const assign = (key, value) => (settings[key] = value)
  const nested = (group, field, name, v) => {
    settings[group] ??= {}
    settings[group][field] ??= {}
    settings[group][field][name] = v
  }
  for (const [k, v] of simple) {
    if (Object.hasOwn(tags, k)) assign(tags[k], numeric(v, k))
    else if (k === 'Temperature') assign('kelvin', numeric(v, k))
    else if (k === 'WhiteBalance') {
      const choice = { 'as shot': 'as-shot', daylight: 'daylight', auto: 'auto' }[v.toLowerCase()]
      if (choice) assign('whiteBalance', choice)
      else if (v !== 'Custom') ignored.push(k)
    } else if (k === 'ConvertToGrayscale') {
      if (yes(v)) assign('tone', 'mono')
    } else if (k === 'AutoLateralCA') assign('removeCA', yes(v))
    else if (k === 'Exposure' && !simple.has('Exposure2012')) assign('exposure', numeric(v, k))
    else if (k === 'Contrast' && !simple.has('Contrast2012')) assign('contrast', numeric(v, k))
    else if (k === 'Clarity' && !simple.has('Clarity2012')) assign('clarity', numeric(v, k))
    else if (Object.hasOwn(grading, k)) {
      const [field, name] = grading[k]
      nested('grade', field, name, numeric(v, k))
    } else if (!skip.has(k) && !['CropLeft', 'CropTop', 'CropRight', 'CropBottom'].includes(k)) {
      const key = Object.keys(mixers).find((p) => k.startsWith(p))
      const color = key && Object.keys(rawColors).find((c) => upper(c) === k.slice(key.length))
      if (color) nested('mixer', mixers[key], color, numeric(v, k))
      else ignored.push(k)
    }
  }
  const rect = ['CropLeft', 'CropTop', 'CropRight', 'CropBottom']
  if (rect.every((x) => simple.has(x)) && (!simple.has('HasCrop') || yes(simple.get('HasCrop'))))
    assign(
      'crop',
      rect.map((k) => numeric(simple.get(k), k)),
    )
  for (const [k, list] of points) {
    settings.curves ??= {}
    settings.curves[pointKeys[k]] = list
  }
  check(custom || Object.keys(settings).length, '文件内没有可用的显影设置')
  // When reading a file that another application has changed, recognised
  // Camera Raw fields always win over an earlier PhotoSuper extension.
  return { settings: validateRaw(settings), ignored: ignored.slice(0, 128) }
}

export function writeRawXmp(input, info) {
  const o = rawSettings(input),
    base = {
      Version: '16.0',
      ProcessVersion: '15.4',
      HasSettings: 'True',
      AlreadyApplied: info ? 'True' : 'False',
    }
  base.WhiteBalance =
    o.kelvin || o.tint || o.multipliers || o.temperature
      ? 'Custom'
      : { 'as-shot': 'As Shot', auto: 'Auto', daylight: 'Daylight' }[o.whiteBalance]
  if (o.kelvin) base.Temperature = Math.round(o.kelvin)
  base.AutoLateralCA = Number(o.removeCA)
  base.ConvertToGrayscale = o.tone === 'mono' ? 'True' : 'False'
  for (const [key, [label, min, max, value, step, tag]] of Object.entries(rawAdjustments)) base[tag] = o[key]
  for (const [key, field] of Object.entries(mixers))
    for (const color of Object.keys(rawColors)) {
      const value = o.mixer[field]?.[color]
      if (value != null) base[key + upper(color)] = value
    }
  for (const [k, [field, name]] of Object.entries(grading)) {
    const value = o.grade[field]?.[name]
    if (value != null) base[k] = value
  }
  base.HasCrop = o.crop.join(',') !== '0,0,1,1' || o.angle ? 'True' : 'False'
  if (base.HasCrop === 'True') [base.CropLeft, base.CropTop, base.CropRight, base.CropBottom] = o.crop
  const attrs = Object.entries(base)
    .map(([k, v]) => 'crs:' + k + '="' + escape(v) + '"')
    .join('\n    ')
  const curves = Object.entries(pointKeys)
    .map(([tag, key]) => {
      const list = o.curves[key]
      if (!list) return ''
      return (
        '<crs:' +
        tag +
        '><rdf:Seq>' +
        list.map(([x, y]) => '<rdf:li>' + x + ', ' + y + '</rdf:li>').join('') +
        '</rdf:Seq></crs:' +
        tag +
        '>'
      )
    })
    .join('')
  const text = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="${rdf}">
  <rdf:Description rdf:about="" xmlns:crs="${crs}" xmlns:psraw="${extra}"
    ${attrs}>
   ${curves}
   <psraw:Recipe>${escape(JSON.stringify(rawChanges(o)))}</psraw:Recipe>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`
  const data = new TextEncoder().encode(text)
  check(data.length <= cap, '显影设置超过 XMP 容量')
  return data
}
