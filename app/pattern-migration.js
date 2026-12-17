import { check } from '../core/surface.js'
import { patternReduction, patternTargets } from '../core/pattern-resample.js'
import { applyOperation, renderDocument, snapshot } from '../core/document.js'
import { compareCanvases } from '../core/difference.js'
import { propertyPanel } from './styles-panel.js'
import { choose, toast } from './ui.js'
import { documentPatterns } from '../core/pattern-tool.js'
import { writePAT } from '../core/pattern-library.js'

export function legacyPatternPanel({ doc, layer, paint, apply, download }) {
  const targets = patternTargets(layer)
  check(targets.length, '请选择带有图案填充、图案叠加或图案描边的图层')
  function available(target) {
    try {
      return !!patternReduction(doc, layer, target)
    } catch {
      return false
    }
  }
  const first = targets.findIndex(available)
  if (first === -1) patternReduction(doc, layer, targets[0])
  const options = Object.fromEntries(
    targets.map(({ label, paint }, i) => [i, label + ' · ' + Math.round(100 * (paint.scale ?? 1)) + '%']),
  )
  const hasReference =
    doc.original &&
    doc.composite &&
    !doc.dirty &&
    doc.composite.width === doc.width &&
    doc.composite.height === doc.height &&
    doc.versionInfo?.hasRealMergedData !== false &&
    !doc.missingLayers
  const body = `${choose('图案位置', 'target', options, String(first))}
 <div class="patternChange"><span></span><b>→</b><span></span></div>
 <div class="patternMessage">先缩小图案，再补偿缩放比例。只替换选中的图案引用，保留原图案和偏移。</div>
 <div class="patternOriginal">
 <div class="patternMessage">Photoshop 重存时可能移除不再使用的图案。</div>
 <button data-original>导出原图案</button></div>
 ${hasReference ? '<button data-compare>与原稿合成图对照</button><div class="patternResult" hidden></div>' : '<div class="patternMessage">需要刚打开且带有合成图的原稿才能对照。可切换实时预览检查纹理。</div>'}`
  function ops() {
    const { target, index } = targets[+q('[name=target]').value]
    return [{ op: 'pattern', action: 'smooth', id: layer.id, target, ...(index == null ? {} : { index }) }]
  }
  const { box, q, preview } = propertyPanel({ title: '旧版图案缩放', body, doc, paint, apply, ops })
  box.classList.add('legacyPatternPanel')
  const picker = q('[name=target]'),
    compare = q('[data-compare]'),
    result = q('.patternResult')
  for (const [i, target] of targets.entries()) picker.options[i].disabled = !available(target)
  q('[data-original]').onclick = async () => {
    try {
      const { ref } = patternReduction(doc, layer, targets[+picker.value])
      const entry = documentPatterns(doc).find(({ pattern }) => pattern.id === ref.id)
      check(entry, '缺少图案原始记录')
      if (await download('原图案.pat', writePAT([entry]), 'application/octet-stream')) toast('已导出原图案')
    } catch (error) {
      q('.warn').hidden = false
      q('.warn').textContent = error.message
    }
  }
  const measure = (d) => compareCanvases(doc.composite, renderDocument({ ...d, recompose: true }))
  let baseline
  if (compare)
    compare.onclick = () => {
      try {
        baseline ??= measure(doc)
        const draft = snapshot(doc)
        applyOperation(draft, ops()[0])
        const after = measure(draft)
        const row = (label, m) =>
          `<tr><td>${label}</td><td>${m.mae.toFixed(4)}</td><td>${m.max}</td><td>${m.affected.toLocaleString('zh-CN')}</td></tr>`
        const verdict =
          after.mae === baseline.mae
            ? '平均差相同，请检查局部纹理'
            : after.mae < baseline.mae
              ? '转换后更接近原稿'
              : '当前方式更接近原稿，建议取消'
        result.innerHTML = `<table><thead><tr><th>重绘</th><th>平均差</th><th>最大差</th><th>超差像素</th></tr></thead>
    <tbody>${row('当前', baseline)}${row('转换后', after)}</tbody></table>
    <strong>${verdict}</strong><div class="patternMessage">对照全图的 8 位预览，超差指差值大于 2。</div>`
        result.hidden = false
      } catch (error) {
        q('.warn').hidden = false
        q('.warn').textContent = error.message
      }
    }
  function update() {
    if (result) result.hidden = true
    const { ref, percent, scale, width, height } = patternReduction(doc, layer, targets[+picker.value])
    const [a, b] = box.querySelectorAll('.patternChange span')
    a.textContent = ref.bounds.w + ' × ' + ref.bounds.h + ' · ' + percent + '%'
    b.textContent = width + ' × ' + height + ' · ' + Math.round(scale * 100) + '%'
    a.title = ref.name
    preview()
  }
  picker.onchange = update
  update()
}
