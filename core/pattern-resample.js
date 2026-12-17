import { check, number } from './surface.js'
import { ensurePatternVariant } from './pattern-tool.js'
import { makePattern } from './pattern-library.js'
import { reducedPattern } from './pattern-sample.js'

export function patternTargets(layer) {
  const targets = []
  if (layer.vectorFill?.type === 'pattern')
    targets.push({ target: 'fill', label: '图案填充', paint: layer.vectorFill })
  const overlay = layer.effects?.patternOverlay
  if (overlay?.pattern && overlay.present !== false)
    targets.push({ target: 'overlay', label: '图案叠加', paint: overlay })
  const strokes = layer.effects?.stroke
  if (Array.isArray(strokes))
    strokes.forEach((stroke, index) => {
      if (stroke?.fillType === 'pattern' && stroke.pattern && stroke.present !== false)
        targets.push({ target: 'stroke', index, label: '图案描边 ' + (index + 1), paint: stroke.pattern })
    })
  return targets
}
export function patternReduction(doc, layer, o) {
  const stroke = o.target === 'stroke'
  check(stroke || o.index == null, '只有图案描边需要序号')
  const index = stroke ? number(o.index ?? 0, 0, 9, true) : undefined
  const chosen = patternTargets(layer).find((v) => v.target === o.target && v.index === index)
  check(chosen, '请选择已有的图案填充、叠加或描边')
  const { paint } = chosen
  const ref = doc.patterns?.find((p) => p.id === (paint.pattern || paint).id)
  check(ref, '找不到原始图案资源，请保留原稿')
  check(!paint.angle, '旋转图案使用不同的取样方式，请先将角度归零')
  const percent = Math.round((paint.scale ?? 1) * 100)
  check(percent >= 1 && percent < 100, '请选择缩放在 1% 到 99% 的图案')
  const { w, h } = ref.bounds || {}
  check(w > 0 && h > 0 && ref.data?.length === 4 * w * h, '图案像素缺失')
  const steps = Math.ceil(Math.log2(100 / percent))
  const factor = 2 ** steps
  function reduced(size) {
    for (let j = 0; j < steps && size % 2 === 0; j++) size /= 2
    return size
  }
  return {
    ref,
    percent,
    index,
    steps,
    scale: (percent * factor) / 100,
    width: reduced(w),
    height: reduced(h),
  }
}
// Store a separate, native tile at the lower resolution. Scaling that tile up
// by the inverse factor leaves phase and repeat spacing unchanged, including
// odd-sized tiles which must span several repeats. Never rewrite a shared PAT.
const cache = new WeakMap()
function entryFor(ref, steps) {
  const existing = cache.get(ref)?.deref()
  if (existing?.steps === steps) return existing
  const { data, w, h, step } = reducedPattern(ref, steps)
  const name = (ref.name || '图案').slice(0, 990).replace(/[\uD800-\uDBFF]$/, '') + ' · 1/' + step
  const entry = { ...makePattern(w, h, data, name), steps }
  if (typeof WeakRef !== 'undefined') cache.set(ref, new WeakRef(entry))
  return entry
}
export function smoothPattern(doc, op, layer) {
  check(
    op.name == null && op.library == null && op.selection == null && op.bytes == null,
    '旧版图案缩放仅接受图层和图案位置',
  )
  const { ref, steps, scale, index } = patternReduction(doc, layer, op)
  const active = doc.activePattern ?? doc.patterns.at(-1)?.id
  const variant = ensurePatternVariant(doc, entryFor(ref, steps), op.target === 'fill')
  doc.activePattern = active
  const { id } = op
  const fields = { id, patternId: variant.id, scale }
  if (op.target === 'fill') return { op: 'patternLayer', ...fields }
  if (op.target === 'overlay') return { op: 'effect', kind: 'patternOverlay', ...fields }
  return { op: 'effect', kind: 'stroke', index, ...fields }
}
