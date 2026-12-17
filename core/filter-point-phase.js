// Early color-plane implementations consume an unrecorded number of
// draws before placing the dot lattice. A saved, unblended result can
// identify the position in the sequence without replacing the PSD seed.
import { random15, siteSeparation } from './filter-lattice.js'

const code = (r, g, b) => ((r + 63) << 14) | ((g + 63) << 7) | (b + 63)
function sample(src, after, w, h, n, cols, mask) {
  const seen = new Map()
  const stride = Math.max(1, Math.ceil((w * h) / (48 * 1024)))
  // Probe only part of the input. Exact per-channel offsets are observable
  // at dot centers, away from clipped highlights and masked edges.
  for (let p = 0; p < w * h; p += p < Math.min(n * w, 32 * 1024) ? 1 : stride) {
    const i = p * 4
    if (src[i + 3] < 1 || after[i + 3] < 1 || (mask && mask[p] < 1)) continue
    const r = Math.round(after[i] * 255),
      g = Math.round(after[i + 1] * 255),
      b = Math.round(after[i + 2] * 255)
    if (!r || !g || !b || r === 255 || g === 255 || b === 255) continue
    const dr = r - Math.round(src[i] * 255),
      dg = g - Math.round(src[i + 1] * 255),
      db = b - Math.round(src[i + 2] * 255)
    if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) > 63) continue
    const x = p % w,
      y = Math.floor(p / w),
      index = Math.floor(y / n) * cols + Math.floor(x / n)
    const v = code(dr, dg, db)
    if (!seen.has(v)) seen.set(v, index)
    else seen.set(v, null)
  }
  return seen
}
// Each dot consumes two draws per color plane. Vote for the same
// starting index across cells and both possible centers within a cell.
// A second peak of similar strength is ambiguous, so do not register it.
function locate(seq, seen, ncells, span, limit) {
  const votes = new Uint16Array(limit + 1)
  const match = (j) => (seq[j] & 63) - (seq[j + 1] & 63)
  let best = 0,
    value = 0
  for (let i = 4 * ncells; i < limit + 4 * ncells; i++) {
    const ref = seen.get(code(match(i), match(i + span), match(i + span * 2)))
    if (ref == null) continue
    const t = i - ref * 4
    for (let j = t; j >= t - 2; j -= 2) {
      if (j < 4 * ncells || j > limit) continue
      const m = ++votes[j]
      if (m > value) {
        best = j
        value = m
      }
    }
  }
  if (value < 12) return
  for (let j = 0; j < votes.length; j++) if (j !== best && votes[j] * 5 >= value * 4) return
  return { anchors: value, best }
}
// Walk the position stream backwards. For each pair the last two draws
// locate the second site. Earlier attempts must have failed the spacing
// test relative to the first. Use the observed centers to prune possible
// paths, including the clipped final column and the partial bottom row.
// Bound both work and branching on untrusted images.
function recover(seq, w, h, n, cols, ncells, { anchors, best }, src, after, mask) {
  // Color offsets are exact at exposed centers. A partial last row or
  // a clipped rightmost column can contain coincident points instead.
  const span = 4 * cols * (Math.ceil(h / n) + 1)
  function agrees(x, y, site) {
    if (x >= w - 1 || y >= h - 1) return true
    const i = 4 * (y * w + x)
    if (src[i + 3] < 1 || after[i + 3] < 1 || (mask && mask[i / 4] < 1)) return true
    for (let c = 0; c < 3; c++) {
      const k = best + 2 * site + c * span
      const expected = Math.min(
        255,
        Math.max(0, Math.round(src[i + c] * 255) + (seq[k] & 63) - (seq[k + 1] & 63)),
      )
      if (Math.round(after[i + c] * 255) !== expected) return false
    }
    return true
  }
  const sep = siteSeparation(n),
    diameter = 2 * (Math.sqrt(sep) - 1)
  let ends = [best],
    budget = 3500000
  for (let j = ncells - 1; j >= 0; j--) {
    const x = (j % cols) * n,
      y = Math.floor(j / cols) * n
    const rx = w - 1 - x,
      ry = h - 1 - y
    const partial = y + n > h
    const previous = new Set()
    for (const e of ends) {
      if (e < (j + 1) * 4) continue
      const bx = Math.min(rx, seq[e - 2] % n),
        by = Math.min(ry, seq[e - 1] % n)
      if (!partial && !agrees(x + bx, y + by, 2 * j + 1)) continue
      let l = Infinity,
        r = -Infinity,
        t = Infinity,
        u = -Infinity
      for (let p = e - 4; p >= j * 4; p -= 2) {
        if (--budget < 0 || p < e - 160) return
        const ax = Math.min(rx, seq[p] % n),
          ay = Math.min(ry, seq[p + 1] % n)
        if (
          (partial || agrees(x + ax, y + ay, 2 * j)) &&
          (partial || (ax - bx) ** 2 + (ay - by) ** 2 >= sep)
        ) {
          let ok = true
          for (let i = p + 2; i < e - 2; i += 2) {
            const px = Math.min(rx, seq[i] % n),
              py = Math.min(ry, seq[i + 1] % n)
            if ((ax - px) ** 2 + (ay - py) ** 2 >= sep) {
              ok = false
              break
            }
          }
          if (ok) previous.add(p)
        }
        if (partial) break
        l = Math.min(l, ax)
        r = Math.max(r, ax)
        t = Math.min(t, ay)
        u = Math.max(u, ay)
        if (r - l > diameter || u - t > diameter) break
      }
    }
    if (!previous.size || previous.size > 192) return
    ends = Array.from(previous)
  }
  // Possible starts may converge before the first visible cell.
  // Use the median survivor and report the number of alternatives.
  ends.sort((a, b) => a - b)
  return { offset: ends[ends.length >> 1], anchors, choices: ends.length, end: best }
}
export function recoverPointPhase(src, after, w, h, { cellSize: n, randomSeed: seed }, mask) {
  if (!Number.isInteger(n) || n < 3 || n > 300 || !Number.isInteger(seed) || w * h > 4000000) return
  const cols = Math.floor(w / n) + 1,
    rows = Math.ceil(h / n),
    ncells = cols * rows
  if (ncells < 12 || ncells > 65536) return
  const span = (rows + 1) * cols * 4,
    limit = 65536 + 32 * ncells
  const seen = sample(src, after, w, h, n, cols, mask)
  if (seen.size < 12) return
  const next = random15(seed),
    seq = new Uint16Array(limit + 3 * span + 1)
  for (let i = 0; i < seq.length; i++) seq[i] = next()
  const found = locate(seq, seen, ncells, span, limit)
  if (found) return recover(seq, w, h, n, cols, ncells, found, src, after, mask)
}
