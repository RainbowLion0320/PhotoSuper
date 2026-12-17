import { fontFamily, fontWeight } from './text-style.js'

// System APIs, browser font metadata and names imported from a PSD are all
// treated as plain text. Never interpret a face name as a CSS URL.
export const safeFaceName = (name) =>
  typeof name === 'string' &&
  name.trim().length > 0 &&
  name.length <= 255 &&
  !/["\\\u0000-\u001f\u007f]/.test(name)
const label = (name) => (safeFaceName(name) ? name.trim() : '')
const key = (s) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s._-]/g, '')

export function fontCatalog(list) {
  const faces = new Map()
  for (const row of list || []) {
    const name = label(row?.name || row?.postscriptName)
    if (!name || name.length > 127 || faces.has(name)) continue
    const style = label(row.style)
    const weight =
      Number.isInteger(row.weight) && row.weight >= 1 && row.weight <= 1000
        ? row.weight
        : fontWeight(name + ' ' + style)
    faces.set(name, {
      name,
      family: label(row.family) || fontFamily(name),
      display: label(row.display || row.fullName) || name,
      style,
      weight,
      italic: typeof row.italic === 'boolean' ? row.italic : /italic|oblique|斜体/i.test(name + ' ' + style),
    })
  }
  return faces
}

// These are suggestions for an explicit review only. Never substitute during
// open/save or infer an unrelated family when there is no known alternative.
const alternatives = [
  [
    'PingFang SC',
    'Microsoft YaHei',
    'Microsoft YaHei Light',
    'Source Han Sans SC',
    'Noto Sans CJK SC',
    'Hiragino Sans GB',
    'DengXian',
    'SimHei',
    'STHeitiSC',
    '黑体',
    '微软雅黑',
    '苹方简',
  ],
  [
    'Songti SC',
    'STSongtiSC',
    'SimSun',
    'NSimSun',
    'Source Han Serif SC',
    'Noto Serif CJK SC',
    'STSong',
    '宋体',
  ],
  ['Kaiti SC', 'STKaiti', 'STKaitiSC', 'KaiTi', '楷体'],
  ['Helvetica Neue', 'Helvetica', 'Arial', 'ArialMT', 'Liberation Sans'],
  ['Times New Roman', 'Times', 'Times Roman', 'Liberation Serif'],
  ['Courier New', 'Courier', 'Menlo', 'Consolas', 'Liberation Mono'],
].map((names) => names.map(key))
const nameRoot = (name) =>
  key(
    fontFamily(name).replace(/[-_](?:Thin|UltraLight|ExtraLight|DemiBold|Heavy|SemiBoldItalic|W[1-9])$/i, ''),
  )
const sameRegion = (a, b) => alternatives.some((group) => group.includes(a) && group.includes(b))

export function suggestFace(source, faces) {
  if (!safeFaceName(source) || faces.has(source)) return
  const weight = /-W[1-9]$/i.test(source) ? Number(source.at(-1)) * 100 : fontWeight(source)
  const italic = /italic|oblique/i.test(source)
  const family = nameRoot(source)
  let best = Infinity,
    chosen
  for (const face of faces.values()) {
    let penalty = Infinity
    for (const candidate of [key(face.family), nameRoot(face.name)]) {
      if (family === candidate) penalty = 0
      else if (penalty && sameRegion(family, candidate)) penalty = 250
    }
    const score = penalty + Math.abs(weight - face.weight) + (italic === face.italic ? 0 : 550)
    if (score < best || (chosen && score === best && face.name < chosen.name)) {
      best = score
      chosen = face
    }
  }
  return chosen?.name
}
