// Read RDF by expanded name and patch original XML spans, including
// compact attributes. Unrelated namespaces, history events, comments,
// structured data, prefixes and packet padding stay in the source text.
import { SaxesParser } from 'saxes'
import { check } from './surface.js'
import { concatBytes } from './channel-bytes.js'
import { infoFields, infoLists, namespaces as ns, validLanguage } from './info-fields.js'

const key = (uri, name) => uri + '\0' + name
const expanded = (q) => {
  const [prefix, name] = q.split(':')
  return key(ns[prefix], name)
}
const properties = new Map(Object.entries(infoFields).map(([id, [, q]]) => [expanded(q), id]))
const contacts = expanded('Iptc4xmpCore:CreatorContactInfo')
const legacyDigest = expanded('photoshop:LegacyIPTCDigest')
const cap = 16 * 1024 * 1024
const template = `<?xpacket begin="\ufeff" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="${ns.rdf}">
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`
const html = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#13;')
const quote = (s) =>
  html(s)
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
    .replaceAll('\n', '&#10;')
    .replaceAll('\t', '&#9;')
const literal = (v) => (typeof v === 'boolean' ? (v ? 'True' : 'False') : String(v))
const pair = (k) => k.split('\0')
const nameOf = (node) => key(node.uri, node.local)
const is = (node, q) => node && nameOf(node) === expanded(q)
const attr = (n, q) => Object.values(n.attributes).find((a) => is(a, q))?.value
const compact = (v, n = 65535) => String(v).slice(0, n)
function encoding(bytes) {
  const utf16 =
    bytes[0] === 255 && bytes[1] === 254
      ? 'utf-16le'
      : bytes[0] === 254 && bytes[1] === 255
        ? 'utf-16be'
        : null
  const label =
    utf16 ||
    (bytes[0] === 60 && bytes[1] === 0
      ? 'utf-16le'
      : bytes[0] === 0 && bytes[1] === 60
        ? 'utf-16be'
        : 'utf-8')
  const size = utf16
    ? 2
    : label === 'utf-8' && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191
      ? 3
      : 0
  const prefix = bytes.subarray(0, size)
  const source = new TextDecoder(label, { fatal: true }).decode(bytes.subarray(size))
  const xml = source.replace(/\0+$/, '')
  const tail = source.slice(xml.length)
  return {
    xml,
    encode(value) {
      const text = value + tail
      let body
      if (label === 'utf-8') body = new TextEncoder().encode(text)
      else {
        body = new Uint8Array(text.length * 2)
        const v = new DataView(body.buffer)
        for (let i = 0; i < text.length; i++) v.setUint16(i * 2, text.charCodeAt(i), label === 'utf-16le')
      }
      return concatBytes([prefix, body])
    },
  }
}
function tree(xml) {
  const stack = [],
    all = []
  const parser = new SaxesParser({ xmlns: true })
  let count = 0
  parser.on('doctype', () => {
    throw Error('XMP 文档类型声明受保护')
  })
  parser.on('opentag', (tag) => {
    count += Object.keys(tag.attributes).length + 1
    check(stack.length < 60 && count <= 175000, 'XMP 嵌套或属性过多')
    const end = parser.position,
      start = xml.lastIndexOf('<', end - 1)
    check(start >= 0 && xml[end - 1] === '>', 'XMP 标签位置不明')
    const node = { ...tag, start, head: end, children: [], text: '' }
    if (stack.length) stack.at(-1).children.push(node)
    stack.push(node)
    all.push(node)
  })
  const append = (s) => {
    if (stack.length) stack.at(-1).text += s
  }
  parser.on('text', append)
  parser.on('cdata', append)
  parser.on('closetag', () => {
    const n = stack.pop()
    n.end = parser.position
    n.close = n.isSelfClosing ? n.head - 2 : xml.lastIndexOf('</', n.end)
    check(n.close >= n.start && n.end > n.start, 'XMP 属性未正确关闭')
  })
  parser.write(xml).close()
  const root = all[0]
  const rdf = is(root, 'rdf:RDF') ? root : root?.children.find((n) => is(n, 'rdf:RDF'))
  check(rdf, '未找到 XMP 的 RDF 根元素')
  return { root, rdf, nodes: all.length, all }
}
function attrRanges(xml, parent) {
  if (parent.ranges) return parent.ranges
  const ranges = (parent.ranges = new Map())
  const re = /\s+([^\s"'=<>/]+)\s*=\s*("([^"]*)"|'([^']*)')/gu
  const start = parent.start
  for (const match of xml.slice(start, parent.head).matchAll(re)) {
    const end = start + match.index + match[0].length
    ranges.set(match[1], {
      start: start + match.index,
      end,
      valueStart: end - match[2].length + 1,
      valueEnd: end - 1,
    })
  }
  return ranges
}
function enumerate(parent, xml, contact = false) {
  const rows = []
  for (const item of Object.values(parent.attributes)) {
    if (item.uri === ns.rdf || item.uri === 'http://www.w3.org/2000/xmlns/' || item.uri === ns.xml) continue
    const range = attrRanges(xml, parent).get(item.name)
    check(range, '无法定位 XMP 属性 ' + item.name)
    rows.push({ key: nameOf(item), attribute: item, parent, contact, ...range })
  }
  for (const node of parent.children)
    rows.push({ key: nameOf(node), node, parent, contact, start: node.start, end: node.end })
  return rows
}
const simple = (n) => attr(n, 'rdf:resource') ?? n.children.find((c) => is(c, 'rdf:value'))?.text ?? n.text
function values(row) {
  if (row.attribute) return [row.attribute.value]
  const data = row.node.children.find((v) => v.uri === ns.rdf && ['Alt', 'Seq', 'Bag'].includes(v.local))
  return data ? data.children.filter((v) => is(v, 'rdf:li')).map(simple) : [simple(row.node)]
}
function readValue(row, type) {
  const list = values(row)
    .slice(0, 2048)
    .map((v) => compact(v))
  if (infoLists.has(type)) return { value: list }
  let value = list[0]
  if (type === 'alt') {
    const localized = Object.create(null)
    const alt = row.node?.children.find((v) => is(v, 'rdf:Alt'))
    for (const li of alt?.children || []) {
      const lang = attr(li, 'xml:lang')
      if (is(li, 'rdf:li') && lang && validLanguage.test(lang)) localized[lang] = compact(simple(li))
    }
    if (alt) value = localized['x-default'] ?? Object.values(localized)[0] ?? value
    else if (value != null) localized['x-default'] = value
    return { value, localized }
  }
  if (type === 'boolean')
    value = /^(true|1)$/i.test(value) ? true : /^(false|0)$/i.test(value) ? false : undefined
  if (type === 'rating' || type === 'urgency')
    value = value?.trim() && Number.isFinite(+value) ? +value : undefined
  return { value }
}
const cameraProperties = new Map(
  [
    'tiff:Make',
    'tiff:Model',
    'tiff:Software',
    'tiff:Orientation',
    'exif:DateTimeOriginal',
    'exif:DateTimeDigitized',
    'exif:FNumber',
    'exif:ExposureTime',
    'exif:ExposureBiasValue',
    'exif:ISOSpeedRatings',
    'exif:FocalLength',
    'aux:Lens',
    'aux:SerialNumber',
    'aux:LensSerialNumber',
    'exifEX:LensModel',
    'exifEX:BodySerialNumber',
  ].map((q) => [expanded(q), q.split(':')[1]]),
)
function parseGps(text) {
  const m = String(text)
    .trim()
    .match(/^(\d+(?:\.\d+)?)(?:,\s*(\d+(?:\.\d+)?))?(?:,\s*(\d+(?:\.\d+)?))?\s*([NEWS])$/i)
  return m
    ? (+m[1] + Number(m[2] || 0) / 60 + Number(m[3] || 0) / 3600) * (/[WS]/i.test(m[4]) ? -1 : 1)
    : undefined
}
function coordinate(v, axis) {
  const total = Math.round(Math.abs(v) * 60 * 1e7)
  return (
    Math.floor(total / 6e8) +
    ',' +
    (total % 6e8) / 1e7 +
    (axis === 'lat' ? (v < 0 ? 'S' : 'N') : v < 0 ? 'W' : 'E')
  )
}
const gpsTag = (k) => {
  const [uri, n] = pair(k)
  return (uri === ns.exif || uri === ns.exifEX || uri === ns.Iptc4xmpExt) && n.startsWith('GPS')
}
// For local round-trip comparisons only. A third-party exporter can
// write "Adobe Photoshop" in VersionInfo. Preserve that metric and
// separately classify the last recorded XMP history event. No raw XMP
// or arbitrary software string belongs in a diagnostic report.
function toolFamily(value) {
  const name = value?.trim()
  if (!name) return
  const families = ['Adobe Photoshop', 'Affinity Designer', 'Affinity Photo']
  return families.find(prefix => name === prefix || name.startsWith(prefix + ' ')) || 'Other'
}
function lastEventTool(descriptions) {
  const history = descriptions.flatMap(n => n.children.filter(c => is(c, 'xmpMM:History')))
  if (history.length !== 1) return
  const sequence = history[0].children[0]
  if (!is(sequence, 'rdf:Seq')) return
  const last = sequence.children.filter(n => is(n, 'rdf:li')).at(-1)
  if (!last) return
  const event = last.children.find(n => is(n, 'rdf:Description')) || last
  const agent = n => n.local === 'softwareAgent' &&
    n.uri === 'http://ns.adobe.com/xap/1.0/sType/ResourceEvent#'
  return toolFamily(Object.values(event.attributes).find(agent)?.value || event.children.find(agent)?.text)
}
export function xmpSoftware(input) {
  if (!(input instanceof Uint8Array) || input.length > cap) return
  try {
    const { rdf } = tree(encoding(input).xml)
    const descriptions = rdf.children.filter(
      (n) => is(n, 'rdf:Description') && !attr(n, 'rdf:about') && !attr(n, 'rdf:nodeID'),
    )
    // Photoshop CS3 often recorded only a CreatorTool. A creation
    // program is not evidence about which program last saved the file.
    const creators = descriptions.flatMap(n => [
      attr(n, 'xmp:CreatorTool'),
      ...n.children.filter(c => is(c, 'xmp:CreatorTool')).map(simple),
    ]).filter(Boolean)
    return {
      historyTool: lastEventTool(descriptions),
      creatorTool: creators.length === 1 ? toolFamily(creators[0]) : undefined,
    }
  } catch {
    // Unreadable history is not a pixel decoding failure.
  }
}

export function parseXmp(input) {
  if (!input) input = new TextEncoder().encode(template)
  check(input instanceof Uint8Array && input.length <= cap, 'XMP 数据包不能超过 16 MiB')
  const { xml, encode } = encoding(input)
  const { root, rdf, nodes, all } = tree(xml)
  const rows = [],
    fields = {},
    localized = {},
    camera = {},
    coordinates = {},
    warnings = []
  const descriptions = rdf.children.filter(
    (n) => is(n, 'rdf:Description') && !attr(n, 'rdf:about') && !attr(n, 'rdf:nodeID'),
  )
  let contactRoot
  for (const description of descriptions) {
    const top = enumerate(description, xml)
    for (const item of top) {
      rows.push(item)
      if (item.key === contacts && item.node) {
        const root = item.node.children.find((n) => is(n, 'rdf:Description')) ?? item.node
        contactRoot ??= root
        rows.push(...enumerate(root, xml, true))
      }
    }
  }
  let history = 0,
    hasGps = false,
    digest
  const keys = new Set()
  for (const row of rows) {
    const name = properties.get(row.key)
    if (name) {
      if (keys.has(name)) {
        warnings.push('XMP 出现重复字段 · ' + infoFields[name][0])
        continue
      }
      keys.add(name)
      const v = readValue(row, infoFields[name][2])
      if (v.value != null) fields[name] = v.value
      if (v.localized) localized[name] = v.localized
    } else if (row.key === legacyDigest) digest = values(row)[0]
    else if (cameraProperties.has(row.key))
      camera[cameraProperties.get(row.key)] = compact(values(row).join(', '), 512)
    else if (row.key === expanded('xmpMM:History')) history = row.node?.children[0]?.children.length || 0
    if (gpsTag(row.key)) {
      hasGps = true
      coordinates[pair(row.key)[1]] = compact(values(row)[0] || '', 90)
    }
  }
  const latitude = parseGps(coordinates.GPSLatitude),
    longitude = parseGps(coordinates.GPSLongitude)
  let gps
  if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
    gps = { latitude, longitude }
    const [n, d = 1] = (coordinates.GPSAltitude || 'x').split('/').map(Number)
    if (Number.isFinite(n / d)) gps.altitude = (n / d) * (coordinates.GPSAltitudeRef === '1' ? -1 : 1)
  }
  const nestedGps = []
  const topGPS = new Set(rows.filter((r) => gpsTag(r.key)).map((r) => r.start))
  for (const node of all) {
    if (gpsTag(nameOf(node)) && !topGPS.has(node.start)) nestedGps.push({ start: node.start, end: node.end })
    for (const item of Object.values(node.attributes)) {
      if (gpsTag(nameOf(item))) {
        const range = attrRanges(xml, node).get(item.name)
        check(range, '无法定位 XMP GPS 信息')
        if (!topGPS.has(range.start)) nestedGps.push(range)
      }
    }
  }
  if (nestedGps.length) hasGps = true
  return {
    xml,
    encode,
    root,
    rdf,
    nodes,
    rows,
    fields,
    localized,
    camera,
    hasGps,
    gps,
    digest,
    history,
    warnings,
    contactRoot,
    nestedGps,
    foreignSubject: descriptions.length !== rdf.children.length,
  }
}

function property(q, type, value) {
  const [prefix] = q.split(':')
  const xmlns = ' xmlns:' + prefix + '="' + ns[prefix] + '"'
  const attr = type === 'alt' || infoLists.has(type) ? ' xmlns:rdf="' + ns.rdf + '"' : ''
  let body
  if (type === 'alt') {
    const langs = Object.entries(value).sort(([a], [b]) =>
      a === 'x-default' ? -1 : b === 'x-default' ? 1 : 0,
    )
    body =
      '<rdf:Alt>' +
      langs.map(([lang, v]) => '<rdf:li xml:lang="' + quote(lang) + '">' + html(v) + '</rdf:li>').join('') +
      '</rdf:Alt>'
  } else if (infoLists.has(type)) {
    const tag = type === 'bag' ? 'rdf:Bag' : 'rdf:Seq'
    body = '<' + tag + '>' + value.map((v) => '<rdf:li>' + html(v) + '</rdf:li>').join('') + '</' + tag + '>'
  } else body = html(literal(value))
  return '<' + q + xmlns + attr + '>' + body + '</' + q + '>'
}
function insertion(node, body) {
  if (node.isSelfClosing)
    return { start: node.close, end: node.end, text: '>' + body + '</' + node.name + '>' }
  return { start: node.close, end: node.close, text: body }
}
function dropField(k, remove) {
  const [uri, n] = pair(k)
  if (
    remove.has('history') &&
    uri === ns.xmpMM &&
    [
      'History',
      'Ingredients',
      'DerivedFrom',
      'DocumentID',
      'OriginalDocumentID',
      'InstanceID',
      'VersionID',
      'Versions',
      'RenditionClass',
      'RenditionParams',
      'Manager',
      'ManageTo',
      'ManageUI',
      'ManagerVariant',
    ].includes(n)
  )
    return true
  if (remove.has('location') && uri === ns.Iptc4xmpExt && ['LocationShown', 'LocationCreated'].includes(n))
    return true
  if (remove.has('thumbnails') && uri === ns.xmp && n === 'Thumbnails') return true
  if (
    remove.has('exif') &&
    ([ns.exif, ns.exifEX, ns.aux].includes(uri) ||
      (uri === ns.tiff &&
        ![
          'ImageWidth',
          'ImageLength',
          'BitsPerSample',
          'PhotometricInterpretation',
          'SamplesPerPixel',
          'XResolution',
          'YResolution',
          'ResolutionUnit',
        ].includes(n)))
  )
    return true
  return remove.has('gps') && gpsTag(k)
}
export function patchXmp(
  existing,
  { fields = {}, localized = {}, remove = new Set(), gps, digest, image, protectLanguages = false } = {},
) {
  const src = existing || parseXmp()
  const plan = new Map(),
    patches = [],
    additions = [],
    extraContact = []
  function put(q, type, value) {
    plan.set(expanded(q), { q, type, value })
  }
  for (const name of new Set([...Object.keys(fields), ...Object.keys(localized)])) {
    const [, q, type] = infoFields[name]
    let value = fields[name]
    if (type === 'alt') {
      const langs =
        value === null ? Object.create(null) : Object.assign(Object.create(null), src.localized[name])
      if (value != null) langs['x-default'] = value
      for (const [lang, t] of Object.entries(localized[name] || {})) {
        check(validLanguage.test(lang), 'XMP 语言标记无效')
        const key = Object.keys(langs).find((x) => x.toLowerCase() === lang.toLowerCase()) || lang
        if (t == null || t === '') delete langs[key]
        else langs[key] = t
      }
      // Photoshop 27.4 can replace the only translated RDF alternative
      // with x-default when it resaves a PSD. Rebuild a private fallback
      // only for the specific property that is being rewritten.
      if (
        protectLanguages &&
        langs['x-default'] &&
        Object.keys(langs).length === 2 &&
        new Set(Object.values(langs)).size === 2
      )
        langs['x-photosup'] = langs['x-default']
      value = Object.keys(langs).length ? langs : null
    }
    put(q, type, value)
  }
  if (gps) {
    put('exif:GPSLatitude', 'text', coordinate(gps.latitude, 'lat'))
    put('exif:GPSLongitude', 'text', coordinate(gps.longitude, 'lon'))
    if (gps.altitude != null) {
      put('exif:GPSAltitude', 'text', Math.round(Math.abs(gps.altitude) * 1000) + '/1000')
      put('exif:GPSAltitudeRef', 'text', gps.altitude < 0 ? 1 : 0)
    }
  }
  if (digest !== undefined && src.digest !== undefined) put('photoshop:LegacyIPTCDigest', 'text', digest)
  if (image) {
    const sizes = {
      'tiff:Orientation': 1,
      'tiff:ImageWidth': image.width,
      'tiff:ImageLength': image.height,
      'exif:PixelXDimension': image.width,
      'exif:PixelYDimension': image.height,
    }
    if ('profile' in image && src.rows.some((r) => r.key === expanded('photoshop:ICCProfile')))
      put('photoshop:ICCProfile', 'text', image.profile?.name || null)
    for (const [q, value] of Object.entries(sizes))
      if (value && src.rows.some((r) => r.key === expanded(q) && String(value) !== values(r)[0]))
        put(q, 'text', value)
  }
  const written = new Set()
  for (const row of src.rows) {
    if (remove.has('contact') && row.key === contacts) {
      patches.push({ ...row, text: '' })
      continue
    }
    if (row.contact && remove.has('contact')) continue
    const edit = plan.get(row.key)
    if (!edit && !dropField(row.key, remove) && !(gps && gpsTag(row.key))) continue
    if (!edit || edit.value == null || written.has(row.key)) {
      patches.push({ ...row, text: '' })
      continue
    }
    const { q, type, value } = edit
    if (row.attribute && (type === 'alt' || infoLists.has(type))) {
      patches.push({ ...row, text: '' })
      continue
    }
    if (row.attribute) patches.push({ start: row.valueStart, end: row.valueEnd, text: quote(literal(value)) })
    else if (
      !infoLists.has(type) &&
      type !== 'alt' &&
      !row.node.isSelfClosing &&
      !row.node.children.length &&
      attr(row.node, 'rdf:resource') === undefined
    )
      patches.push({ start: row.node.head, end: row.node.close, text: html(literal(value)) })
    else patches.push({ ...row, text: property(q, type, value) })
    written.add(row.key)
  }
  for (const [key, { q, type, value }] of plan) {
    if (written.has(key) || value == null) continue
    const encoded = property(q, type, value)
    if (type === 'contact') extraContact.push(encoded)
    else additions.push(encoded)
  }
  if (extraContact.length) {
    const body = extraContact.join('\n')
    if (src.contactRoot && !remove.has('contact')) patches.push(insertion(src.contactRoot, body))
    else
      additions.push(
        '<Iptc4xmpCore:CreatorContactInfo xmlns:Iptc4xmpCore="' +
          ns.Iptc4xmpCore +
          '" rdf:parseType="Resource">' +
          body +
          '</Iptc4xmpCore:CreatorContactInfo>',
      )
  }
  if (additions.length)
    patches.push(
      insertion(
        src.rdf,
        '\n  <rdf:Description xmlns:rdf="' +
          ns.rdf +
          '" rdf:about="">\n   ' +
          additions.join('\n   ') +
          '\n  </rdf:Description>\n ',
      ),
    )
  if (remove.has('gps') || gps) {
    for (const item of src.nestedGps) patches.push({ ...item, text: '', nested: true })
  }
  if (!patches.length) return
  const parts = []
  let end = 0
  for (const patch of patches.sort(
    (a, b) => a.start - b.start || Number(!!a.nested) - Number(!!b.nested) || b.end - a.end,
  )) {
    if (patch.nested && patch.end <= end) continue
    check(end <= patch.start && patch.end >= patch.start, 'XMP 修改范围冲突，已停止写入')
    parts.push(src.xml.slice(end, patch.start), patch.text)
    end = patch.end
  }
  parts.push(src.xml.slice(end))
  const bytes = src.encode(parts.join(''))
  check(bytes.length <= cap, '修改后的 XMP 超过 16 MiB')
  parseXmp(bytes)
  return bytes
}

// JPEG ExtendedXMP splits the RDF graph between two packets. Keep intact
// top-level properties (including structured values, comments and qualifiers)
// in one of them. Rebind inherited namespaces when joining the descriptions.
const utf8 = new TextEncoder()
const extensionKey = expanded('xmpNote:HasExtendedXMP')
function sliceXml(src, start, end, skip) {
  const parts = []
  let at = start
  for (const row of skip.sort((a, b) => a.start - b.start)) {
    check(row.start >= at && row.end <= end, 'XMP 分包范围有误')
    parts.push(src.xml.slice(at, row.start))
    at = row.end
  }
  parts.push(src.xml.slice(at, end))
  return parts.join('')
}
function fragment(src, descriptions, skip = []) {
  const inherited = new Map()
  for (const node of [src.root, src.rdf]) {
    for (const a of Object.values(node.attributes))
      if (a.uri === 'http://www.w3.org/2000/xmlns/') inherited.set(a.name, a.value)
  }
  const drop = new Map()
  for (const row of skip) {
    if (!drop.has(row.parent)) drop.set(row.parent, [])
    drop.get(row.parent).push(row)
  }
  const parts = []
  let len = 0
  for (const d of descriptions) {
    const head = '<' + d.name
    const extra = [...inherited]
      .filter(([name]) => !Object.hasOwn(d.attributes, name))
      .map(([name, value]) => ' ' + name + '="' + quote(value) + '"')
      .join('')
    const xml = head + extra + sliceXml(src, d.start + head.length, d.end, drop.get(d) || [])
    len += xml.length
    check(len <= cap, '合并后的 XMP 数据包超过 16 MiB')
    parts.push(xml)
  }
  return parts.join('\n')
}
function withBody(body) {
  const fresh = parseXmp()
  return utf8.encode(fresh.xml.slice(0, fresh.rdf.close) + body + '\n' + fresh.xml.slice(fresh.rdf.close))
}
export function joinExtendedXmp(bytes, guid, more) {
  const a = parseXmp(bytes),
    b = parseXmp(more)
  const link = a.rows.filter((r) => r.key === extensionKey)
  check(link.length === 1 && values(link[0])[0].toUpperCase() === guid, '扩展 XMP 与标准 XMP 标识不符')
  const ids = new Set(a.rows.filter((r) => !r.contact).map((r) => r.key))
  for (const row of b.rows) if (!row.contact) check(!ids.has(row.key), '标准和扩展 XMP 属性冲突')
  const result = withBody(fragment(a, a.rdf.children, link) + '\n' + fragment(b, b.rdf.children))
  parseXmp(result)
  return result
}
export function jpegPackets(bytes, hash) {
  const src = parseXmp(bytes)
  const encoded = utf8.encode(src.xml.replace(/^\s*<\?xml[^?]*\?>/, ''))
  if (encoded.length <= 65504) return { main: encoded }
  const top = src.rows.filter((r) => !r.contact)
  check(!top.some((r) => r.key === extensionKey), '源 XMP 已引用其他数据包，不能二次分包')
  const preferred = new Set([
    'title',
    'authors',
    'description',
    'rights',
    'marked',
    'rating',
    'credit',
    'keywords',
    'rightsUrl',
    'created',
    'label',
  ])
  let count = 0
  const chosen = new Set()
  for (const row of top) {
    if (!preferred.has(properties.get(row.key))) continue
    const n = utf8.encode(src.xml.slice(row.start, row.end)).length
    if (count + n > 45000) continue
    count += n
    chosen.add(row)
  }
  for (const pass of [chosen, new Set()]) {
    const ext = utf8.encode(sliceXml(src, src.root.start, src.root.end, [...pass]))
    const guid = hash(ext)
    const core = fragment(
      src,
      new Set([...pass].map((row) => row.parent)),
      top.filter((r) => !pass.has(r)),
    )
    const link =
      '<rdf:Description xmlns:xmpNote="' +
      ns.xmpNote +
      '" rdf:about="" xmpNote:HasExtendedXMP="' +
      guid +
      '"/>'
    const main = withBody(link + '\n' + core)
    if (main.length <= 65504) return { main, ext, guid }
  }
  throw Error('扩展 XMP 无法分包')
}
