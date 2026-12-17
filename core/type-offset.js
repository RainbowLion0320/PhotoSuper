// Styles, document-level runs and the UI use UTF-16 offsets. Preserve
// unchanged passages when edits affect both ends of a styled substring.
// The match index is bounded so long, repetitive titles cannot induce a
// quadratic diff table.
const splitter =
  typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null

function parts(s) {
  if (!/[\ud800-\udfff\u{10000}-\u{10ffff}\u200d\ufe00-\ufe0f\p{Mark}]/u.test(s)) return s
  return splitter ? Array.from(splitter.segment(s), (x) => x.segment) : Array.from(s)
}
function positions(items) {
  if (typeof items === 'string') return null
  const offsets = new Int32Array(items.length + 1)
  for (let i = 0; i < items.length; i++) offsets[i + 1] = offsets[i] + items[i].length
  return offsets
}
function common(a, b, left, right, start, end) {
  if (Math.min(right - left, end - start) < 2) return null
  const keys = new Map()
  for (let i = left; i + 1 < right; i++) {
    const key = a[i] + a[i + 1]
    const bucket = keys.get(key)
    if (!bucket) keys.set(key, [i])
    else if (bucket.length < 8) bucket.push(i)
    else bucket[7] = i
  }
  let best = null
  const chains = new Map()
  for (let j = start; j + 1 < end; j++) {
    const bucket = keys.get(b[j] + b[j + 1])
    if (!bucket) continue
    for (const i of bucket) {
      if (a[i] !== b[j] || a[i + 1] !== b[j + 1]) continue
      const shift = i - j,
        last = chains.get(shift)
      const size = last && last.at === j - 1 ? last.size + 1 : 2
      chains.set(shift, { at: j, size })
      if (size < 3 && !/[\u3000-\u9fff]/u.test(b[j] + b[j + 1])) continue
      const distance = Math.abs(i - left - (j - start))
      if (!best || size > best.size || (size === best.size && distance < best.distance)) {
        best = { old: i + 2 - size, fresh: j + 2 - size, size, distance }
      }
    }
  }
  return best
}

export function offsetMap(previous, text) {
  const refs = new Int32Array(text.length + 1)
  refs[text.length] = previous.length
  if (previous === text) {
    for (let i = 0; i < text.length; i++) refs[i] = i
    return refs
  }
  if (!previous || !text) return refs
  const a = parts(previous),
    b = parts(text),
    from = positions(a),
    to = positions(b)
  function assign(i, j, match) {
    const old = from ? from[i] : i
    if (!to) {
      refs[j] = old
      return
    }
    for (let k = to[j]; k < to[j + 1]; k++) refs[k] = old + (match ? k - to[j] : 0)
  }
  function walk(left, right, start, end, depth) {
    while (left < right && start < end && a[left] === b[start]) assign(left++, start++, true)
    while (left < right && start < end && a[right - 1] === b[end - 1]) assign(--right, --end, true)
    if (start >= end) return
    const found = depth < 16 && common(a, b, left, right, start, end)
    if (found) {
      const { old, fresh, size } = found
      walk(left, old, start, fresh, depth + 1)
      for (let i = 0; i < size; i++) assign(old + i, fresh + i, true)
      walk(old + size, right, fresh + size, end, depth + 1)
      return
    }
    for (let j = start; j < end; j++) assign(Math.max(0, Math.min(right - 1, left + j - start)), j, false)
  }
  walk(0, a.length, 0, b.length, 0)
  return refs
}
