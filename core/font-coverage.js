import { fontRanges } from './type-search.js'

const ignore = /[\p{Cc}\p{Cf}\p{Cs}\p{Z}\p{Default_Ignorable_Code_Point}]/u
const sort = (a, b) => a.codePointAt(0) - b.codePointAt(0)

// Ask the desktop API only for the unique Unicode scalars in each face.
// Keep per-layer counts for review. A glyph lookup is not a shaping test.
export function characterUsage(layers, names) {
  const result = new Map()
  for (const { text, id } of layers) {
    if (!text?.text) continue
    for (const { start, end, font } of fontRanges(text)) {
      if (names && !names.has(font)) continue
      let usage = result.get(font)
      if (!usage) result.set(font, (usage = new Map()))
      let chars = usage.get(id)
      if (!chars) usage.set(id, (chars = new Set()))
      for (const char of text.text.slice(start, end)) if (!ignore.test(char)) chars.add(char)
    }
  }
  return result
}

export async function checkCoverage(usage, missing, signal) {
  const found = new Map()
  for (const [name, layers] of usage) {
    if (signal?.aborted) break
    const chars = new Set()
    for (const set of layers.values()) for (const c of set) chars.add(c)
    if (!chars.size) continue
    const ordered = [...chars].sort(sort)
    const absent = new Set()
    try {
      for (let i = 0; i < ordered.length; i += 4096) {
        if (signal?.aborted) return found
        const chunk = ordered.slice(i, i + 4096).join('')
        const reply = await missing(name, chunk)
        if (typeof reply !== 'string') throw Error('字形信息不可用')
        for (const c of reply) {
          if (!chars.has(c)) throw Error('字形信息无效')
          absent.add(c)
        }
      }
    } catch {
      continue
    }
    const byLayer = new Map()
    if (absent.size)
      for (const [id, set] of layers) {
        let count = 0
        for (const c of set) if (absent.has(c)) count++
        if (count) byLayer.set(id, count)
      }
    found.set(name, {
      checked: chars.size,
      absent: [...absent].sort(sort).join(''),
      missing: absent.size,
      byLayer,
    })
  }
  return found
}
