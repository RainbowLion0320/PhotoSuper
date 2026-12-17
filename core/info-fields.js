import { z } from 'zod'
import { check } from './surface.js'

// Field name, XMP property, RDF shape, legacy IIM record 2 and byte limit.
// XMP holds Unicode and alternate languages. IIM limits apply only to its
// interoperable legacy copy and never truncate the XMP value.
export const namespaces = {
  rdf: 'http://www.w3.org/1999/02/22-rdf-syntax-ns#',
  dc: 'http://purl.org/dc/elements/1.1/',
  xmp: 'http://ns.adobe.com/xap/1.0/',
  xmpNote: 'http://ns.adobe.com/xmp/note/',
  xmpMM: 'http://ns.adobe.com/xap/1.0/mm/',
  xmpRights: 'http://ns.adobe.com/xap/1.0/rights/',
  photoshop: 'http://ns.adobe.com/photoshop/1.0/',
  Iptc4xmpCore: 'http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/',
  Iptc4xmpExt: 'http://iptc.org/std/Iptc4xmpExt/2008-02-29/',
  plus: 'http://ns.useplus.org/ldf/xmp/1.0/',
  exif: 'http://ns.adobe.com/exif/1.0/',
  exifEX: 'http://cipa.jp/exif/1.0/',
  aux: 'http://ns.adobe.com/exif/1.0/aux/',
  tiff: 'http://ns.adobe.com/tiff/1.0/',
  xml: 'http://www.w3.org/XML/1998/namespace',
}
export const infoFields = {
  title: ['文档标题', 'dc:title', 'alt', 5, 64],
  authors: ['作者', 'dc:creator', 'seq', 80, 32],
  authorTitle: ['作者职务', 'photoshop:AuthorsPosition', 'text', 85, 32],
  description: ['描述', 'dc:description', 'alt', 120, 2000],
  writer: ['描述作者', 'photoshop:CaptionWriter', 'text', 122, 32],
  rating: ['评级', 'xmp:Rating', 'rating'],
  label: ['标签', 'xmp:Label', 'text'],
  keywords: ['关键词', 'dc:subject', 'bag', 25, 64],
  rights: ['版权声明', 'dc:rights', 'alt', 116, 128],
  marked: ['版权状态', 'xmpRights:Marked', 'boolean'],
  rightsUrl: ['版权信息网址', 'xmpRights:WebStatement', 'text'],
  usage: ['使用条款', 'xmpRights:UsageTerms', 'alt'],
  owners: ['版权所有者', 'xmpRights:Owner', 'bag'],
  certificate: ['权利证书网址', 'xmpRights:Certificate', 'text'],
  credit: ['署名行', 'photoshop:Credit', 'text', 110, 32],
  source: ['来源', 'photoshop:Source', 'text', 115, 32],
  headline: ['标题', 'photoshop:Headline', 'text', 105, 256],
  jobId: ['工作标识符', 'photoshop:TransmissionReference', 'text', 103, 32],
  instructions: ['说明', 'photoshop:Instructions', 'text', 40, 256],
  created: ['创作时间', 'photoshop:DateCreated', 'date', 55, 8],
  category: ['类别', 'photoshop:Category', 'text', 15, 3],
  categories: ['补充类别', 'photoshop:SupplementalCategories', 'bag', 20, 32],
  urgency: ['紧急程度', 'photoshop:Urgency', 'urgency', 10, 1],
  genre: ['内容类型', 'Iptc4xmpCore:IntellectualGenre', 'text'],
  subjectCodes: ['主题代码', 'Iptc4xmpCore:SubjectCode', 'bag'],
  sceneCodes: ['场景代码', 'Iptc4xmpCore:Scene', 'bag'],
  location: ['具体地点', 'Iptc4xmpCore:Location', 'text', 92, 32],
  city: ['城市', 'photoshop:City', 'text', 90, 32],
  state: ['省 / 州', 'photoshop:State', 'text', 95, 32],
  country: ['国家 / 地区', 'photoshop:Country', 'text', 101, 64],
  countryCode: ['国家 / 地区代码', 'Iptc4xmpCore:CountryCode', 'text', 100, 3],
  contactAddress: ['联系地址', 'Iptc4xmpCore:CiAdrExtadr', 'contact'],
  contactCity: ['城市', 'Iptc4xmpCore:CiAdrCity', 'contact'],
  contactRegion: ['省 / 州', 'Iptc4xmpCore:CiAdrRegion', 'contact'],
  contactPostalCode: ['邮政编码', 'Iptc4xmpCore:CiAdrPcode', 'contact'],
  contactCountry: ['国家 / 地区', 'Iptc4xmpCore:CiAdrCtry', 'contact'],
  contactPhone: ['电话', 'Iptc4xmpCore:CiTelWork', 'contact'],
  contactEmail: ['电子邮件', 'Iptc4xmpCore:CiEmailWork', 'contact'],
  contactUrl: ['工作网址', 'Iptc4xmpCore:CiUrlWork', 'contact'],
  altText: ['辅助功能替代文本', 'Iptc4xmpCore:AltTextAccessibility', 'alt'],
  extendedDescription: ['详细描述', 'Iptc4xmpCore:ExtDescrAccessibility', 'alt'],
  persons: ['照片中的人物', 'Iptc4xmpExt:PersonInImage', 'bag'],
  event: ['事件', 'Iptc4xmpExt:Event', 'alt'],
  organizations: ['组织', 'Iptc4xmpExt:OrganisationInImageName', 'bag'],
  identifier: ['内容标识符', 'dc:identifier', 'text'],
  languages: ['语言', 'dc:language', 'bag'],
  creatorTool: ['创建工具', 'xmp:CreatorTool', 'text'],
  createdAt: ['文件创建时间', 'xmp:CreateDate', 'date'],
  modifiedAt: ['文件修改时间', 'xmp:ModifyDate', 'date'],
  metadataDate: ['元数据时间', 'xmp:MetadataDate', 'date'],
}
export const infoPages = {
  description: ['描述', 'title authors authorTitle writer description rating label keywords'],
  rights: ['版权与许可', 'marked rights rightsUrl usage owners certificate credit source'],
  editorial: [
    'IPTC 内容',
    'headline jobId instructions created category categories urgency genre subjectCodes sceneCodes',
  ],
  location: ['地点与事件', 'location city state country countryCode event persons organizations'],
  contact: [
    '创作者联系信息',
    'contactAddress contactCity contactRegion contactPostalCode contactCountry contactPhone contactEmail contactUrl',
  ],
  access: ['辅助功能', 'altText extendedDescription languages'],
  origin: ['文件来源', 'identifier creatorTool createdAt modifiedAt metadataDate'],
}
export const infoLists = new Set(['bag', 'seq'])
export const infoLocalized = Object.keys(infoFields).filter((k) => infoFields[k][2] === 'alt')
export const privacyGroups = {
  gps: 'GPS 坐标',
  location: '拍摄地点和 GPS',
  contact: '创作者联系信息',
  exif: 'EXIF 记录和相机属性',
  history: 'XMP 编辑历史和文档编号',
  thumbnails: '文档缩略图',
  iptc: '旧版 IPTC 记录',
  xmp: 'XMP 数据包',
  all: '上述记录及版权标记和网址',
}
const text = z
  .string()
  .max(65535)
  .refine(
    (s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(s),
    '文本包含无法写入 XML 的字符',
  )
const list = z.array(text).max(2048)
export const validLanguage = /^(?:x-default|[a-z]{2,8}(?:-[a-z0-9]{1,8})*)$/i
const date = z
  .string()
  .max(40)
  .regex(
    /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12][0-9]|3[01])(?:T(?:[01][0-9]|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?)?)?$/,
    '请使用 ISO 8601 日期与时间',
  )
  .refine((value) => {
    if (value.length < 10) return true
    const d = new Date(value.slice(0, 10) + 'T00:00:00Z')
    return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === value.slice(0, 10)
  }, '日期无效')
const shapes = {
  rating: z.int().min(-1).max(5),
  urgency: z.int().min(0).max(9),
  boolean: z.boolean(),
  date,
  bag: list,
  seq: list,
}
const build = (keys, fn) => z.strictObject(Object.fromEntries(keys.map((k) => [k, fn(k).optional()])))
export const fieldValues = build(Object.keys(infoFields), (k) =>
  (shapes[infoFields[k][2]] || text).nullable(),
)
export const languageValues = build(infoLocalized, () =>
  z.record(z.string().regex(validLanguage), text.nullable()),
)
export const gpsPoint = z.strictObject({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  altitude: z.number().min(-12000).max(100000).optional(),
})
export const metadataFields = {
  fields: fieldValues
    .optional()
    .describe('Set file information. A null removes a field. Authors and keywords are arrays.'),
  localized: languageValues
    .optional()
    .describe(
      'Language alternatives such as {"title":{"zh-CN":"标题"}}. Use null to remove one translation.',
    ),
  gps: gpsPoint.nullable().optional(),
  remove: z
    .array(z.enum(Object.keys(privacyGroups)))
    .max(12)
    .optional()
    .describe('Remove selected document-level records. Embedded files and layer information are separate.'),
  appendKeywords: list.optional(),
  removeKeywords: list.optional(),
  legacy: z
    .enum(['auto', 'strict', 'preserve'])
    .optional()
    .describe(
      'Mirror edited IPTC fields when representable. Strict fails on loss. Preserve leaves IIM unchanged.',
    ),
}
export const metadataStep = z.strictObject({ op: z.literal('metadata'), ...metadataFields })
export function validateMetadata(input) {
  const result = metadataStep.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw Error('文件简介 ' + issue.path.join('.') + ' · ' + issue.message)
  }
  const o = result.data
  check(
    Object.keys(o.fields || {}).length ||
      Object.keys(o.localized || {}).length ||
      o.gps !== undefined ||
      o.remove?.length ||
      o.appendKeywords?.length ||
      o.removeKeywords?.length,
    '请先指定文件简介的修改',
  )
  check(JSON.stringify(o).length <= 4 * 1024 * 1024, '文件简介编辑内容超过 4 MiB')
  return o
}
