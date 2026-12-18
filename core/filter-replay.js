// The layer bitmap in an imported PSD is the output of the entire
// smart-filter stack. Reuse it only if the exact stages that produced
// those pixels are still present, in order, on the same input.
import { maskSamples } from './filter-resources.js'
import { maxSample } from './channel-bytes.js'

const active = (f) => f.enabled !== false && f.opacity !== 0
const mode = (f) => f.blendMode || 'normal'
const amount = (f) => f.opacity ?? 1

function sameSettings(a, b, depth = 0) {
  if (a === b) return true
  if (
    depth > 24 ||
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    a.constructor !== b.constructor
  )
    return false
  if (ArrayBuffer.isView(a)) {
    if (a.byteLength !== b.byteLength) return false
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength),
      y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
    return x.every((n, i) => n === y[i])
  }
  if (a instanceof ArrayBuffer) return false
  const entries = Object.keys(a)
  return (
    entries.length === Object.keys(b).length &&
    entries.every((k) => Object.hasOwn(b, k) && sameSettings(a[k], b[k], depth + 1))
  )
}

function sameEffect(a, b) {
  return (
    a === b ||
    (a.type === b.type &&
      a.sourceIndex != null &&
      a.sourceIndex === b.sourceIndex &&
      a.displacement === b.displacement &&
      sameSettings(a.foregroundColor, b.foregroundColor) &&
      sameSettings(a.backgroundColor, b.backgroundColor) &&
      sameSettings(a.filter, b.filter))
  )
}

const whiteMasks = new WeakMap()
function white(mask, filter) {
  if (!mask) return true
  if (filter.maskExtendWithWhite === false) return false
  if (!whiteMasks.has(mask)) {
    const full = maxSample(mask.depth)
    whiteMasks.set(
      mask,
      !mask.channel && !mask.samples ? mask.value === full : maskSamples(mask).every((v) => v === full),
    )
  }
  return whiteMasks.get(mask)
}

export function replayPlan(doc, layer, filter) {
  const record = layer.filterRecord,
    original = record?.output,
    input = layer.filterInput
  if (
    !original?.canvas ||
    !original.filter.enabled ||
    original.filter.validAtPosition === false ||
    !filter?.enabled ||
    filter.protected ||
    !input ||
    !input.channels ||
    input.channels !== record.input.channels ||
    layer.filterEffectsMasks?.length ||
    doc.mode !== original.mode ||
    doc.depth !== original.depth ||
    doc.width !== original.width ||
    doc.height !== original.height
  )
    return
  const previous = original.filter,
    baseline = previous.list.filter(active),
    list = filter.list.filter(active)
  const added = list.length - baseline.length
  if (!baseline.length || added < 0) return
  let remix
  for (let i = 0; i < baseline.length; i++) {
    const from = baseline[i],
      to = list[added + i]
    if (!sameEffect(from, to)) return
    if (amount(from) !== amount(to) || mode(from) !== mode(to)) {
      // Only the first effect applied directly to the original input has
      // a known unfiltered predecessor. Never blend an unknown intermediate.
      if (baseline.length !== 1) return
      if (amount(from) === 1 && mode(from) === 'normal') remix = { opacity: amount(to), mode: mode(to) }
      else if (mode(from) === mode(to) && amount(to) <= amount(from) && mode(from) !== 'dissolve')
        remix = { opacity: amount(to) / amount(from), mode: 'normal' }
      else return
    }
  }
  const dx = input.left - record.input.left,
    dy = input.top - record.input.top
  const left = original.left + dx,
    top = original.top + dy,
    canvas = original.canvas
  const result = { left, top, canvas, right: left + canvas.width, bottom: top + canvas.height }
  let oldMask = !record.separateMask && previous.maskEnabled !== false && record.mask,
    mask = filter.maskEnabled !== false && layer.filterPixels
  const oldOutside = previous.maskExtendWithWhite === false ? 0 : 1,
    outside = filter.maskExtendWithWhite === false ? 0 : 1
  if (!added && oldMask === mask && !dx && !dy && oldOutside === outside) {
    if (!remix) return { exact: result }
    // An existing partial mask is already included in the saved layer.
    // Scaling a normal blend down scales the entire contribution once.
    if (remix.mode === 'normal' && mode(list[0]) === mode(baseline[0])) return { result, remix, upper: [] }
  }
  if (white(oldMask, previous)) oldMask = null
  if (white(mask, filter)) mask = null
  if (!oldMask && !mask && !added && !remix) return { exact: result }
  if (oldMask) {
    if (added || remix) return
    oldMask = {
      ...oldMask,
      left: oldMask.left + dx,
      top: oldMask.top + dy,
      right: oldMask.right + dx,
      bottom: oldMask.bottom + dy,
    }
  }
  return { result, remix, oldMask, mask, oldOutside, outside, upper: list.slice(0, added) }
}
