import { field, choose, escape, showDialog, onDialogClose } from './ui.js'
import { stackLabels, stackSettings } from '../core/stack-statistics.js'
import { nativeStatistic } from '../core/stack-native.js'
import { smartInfo } from '../core/smart.js'
import { flatten, renderDocument, locate } from '../core/document.js'
import { displayCanvas } from '../core/color-view.js'
import { check } from '../core/surface.js'
import { linkedCanvas } from './linked-canvas.js'
import { makePhotoPreview } from './background-save.js'

const hint = {
  none: '关闭统计模式，恢复源图层的合成效果。智能对象仍可编辑。',
  median: '按通道取中间值。适合移除行人等短暂出现在少数帧中的物体。',
  mean: '按通道平均。静态夜景、天文照片可以多帧平均降噪。',
  maximum: '保留各通道最亮的值。可用于星轨、光绘。',
  minimum: '保留各通道最暗的值，适合提取暗色痕迹。',
  entropy: '统计相同值出现的概率，计算以 2 为底的信息熵。建议使用 32 位文档或降低增益。',
  kurtosis: '四阶中心矩衡量分布的峰度。正态分布的理论峰度为 3。',
  range: '以最大值减最小值，突出变化较大的区域。',
  skewness: '三阶中心矩衡量分布的不对称性。负数要用 32 位保留，也可调节偏移量。',
  standardDeviation: '样本标准差可突出随拍摄时间而变化的部分。',
  summation: '按通道相加。超过白场的细节需要 32 位，或降低增益。',
  variance: '按样本数减一计算方差。低对比区域可以调高增益。',
  percentile: '在相邻次序统计量之间插值。50% 等于中间值。',
  sigmaMean: '逐轮排除距均值超过指定倍数标准差的样本，再取平均值。',
  mad: '计算每个样本到中间值的绝对偏差，再取中间值。',
  rms: '计算平方的平均值，再取平方根。',
  count: '统计非透明的源图层数。用较小增益可让计数映射到灰阶。',
}
const numeric = (label, key, value, min, max, step = 'any') =>
  field(label, key, value, 'number', `step="${step}" min="${min}" max="${max}"`)
export function stackControls(previous, remove = false) {
  const modes = { ...stackLabels }
  if (!remove) delete modes.none
  return `<div class="stackControls">
    ${choose('堆栈模式', 'stackMode', modes, previous?.mode || 'median')}
    <div class="note" data-stack-hint></div>
    <div data-stack-mode="percentile">${numeric('百分位 %', 'percentile', previous?.percentile ?? 50, 0, 100)}</div>
    <div data-stack-mode="sigmaMean">${numeric('标准差倍数', 'sigma', previous?.sigma ?? 2, 0.1, 12)}${numeric('最多轮数', 'iterations', previous?.iterations ?? 3, 1, 10, 1)}</div>
    <div data-stack-mode="output">${numeric('增益', 'gain', previous?.gain ?? 1, 0, 10000)}
    ${numeric('偏移量', 'offset', previous?.offset ?? 0, -10000, 10000)}
    ${choose('存储方式', 'stackStorage', { auto: '自动（原生优先）', photoshop: 'Photoshop 原生', layered: '分层结果与配方' }, previous?.storage === 'layered' ? 'layered' : 'auto')}
    <div class="note" data-stack-storage></div></div>
  </div>`
}
export function stackFields(root) {
  const field = (k) => root.querySelector('[name=' + k + ']')
  const mode = field('stackMode').value
  for (const group of root.querySelectorAll('[data-stack-mode]')) {
    const type = group.dataset.stackMode
    group.hidden = type === 'output' ? mode === 'none' : mode !== type
    for (const el of group.querySelectorAll('input'))
      el.disabled = group.hidden || !!group.parentElement.closest('[hidden]')
  }
  root.querySelector('[data-stack-hint]').textContent = hint[mode]
  const options = stackSettings({
    mode,
    ...Object.fromEntries(
      ['percentile', 'gain', 'offset', 'sigma', 'iterations'].map((k) => [k, +field(k).value]),
    ),
  })
  if (mode === 'none') return options
  const storage = field('stackStorage').value
  const native = storage !== 'layered' && nativeStatistic(options)
  const note = root.querySelector('[data-stack-storage]')
  note.dataset.renderer = native ? 'photoshop' : 'layered'
  note.textContent = native
    ? 'Photoshop 可继续切换模式。原生统计只计入不透明度达到 50% 的像素，输出不透明。如需连续透明度，请选分层结果。'
    : storage === 'photoshop'
      ? '当前参数无法写入 Photoshop 原生堆栈。请切换到自动或分层结果。'
      : '分层结果。保留统计配方、可见结果层和隐藏源照片。其他应用可查看结果。'
  return { ...options, storage }
}
export function stackPanel(tab, apply, showUpper) {
  const doc = tab.doc,
    selected = tab.selected.slice(),
    l = locate(doc, tab.id).l
  const wrap = selected.length > 1
  check(wrap || l.placedLayer, '请先选择一个分层智能对象，或多选相邻的照片图层')
  const info = wrap ? null : smartInfo(doc, l)
  check(!info?.stack?.error, info?.stack?.error)
  const count = wrap ? 1 : flatten(doc.layers).filter((layer) => layer.placedLayer?.id === info.id).length
  const heading = wrap ? selected.length + ' 个图层将组成新的智能对象' : l.name + ' · ' + count + ' 个实例'
  const html = `<div class="stackPanel">
    <section class="photoViewer">
      <div class="photoRow"><strong>${escape(heading)}</strong><button type="button" data-fit>适合</button><button type="button" data-actual>100%</button></div>
      <div class="photoView"><canvas tabindex="0" aria-label="堆栈效果预览"></canvas></div>
      <div class="photoRow"><span class="note" data-stack-report role="status"></span><label><input type="checkbox" name="before">操作前</label></div>
    </section>
    <section class="photoSettings">
       ${stackControls(info?.stack, !!info?.stack)}
       ${count > 1 ? choose('应用到', 'scope', { all: '全部实例', instance: '仅当前实例' }, info?.stack?.storage === 'layered' ? 'all' : 'instance') : ''}
       <div class="note">双击智能对象可编辑源图层，保存后自动重算。</div>
       <div class="warn" data-stack-clip hidden></div>
    </section></div>`
  let form,
    result,
    ctrl,
    timer,
    view,
    closed = false,
    before
  const $ = (s) => form.querySelector(s)
  function steps() {
    const o = stackFields($('.stackControls'))
    const targets = wrap ? [{ op: 'convertSmart', ids: selected, name: '图像堆栈' }] : []
    const scope = $('[name=scope]')?.value
    return [...targets, { op: 'stackMode', id: wrap ? doc.nextId : l.id, ...o, ...(scope ? { scope } : {}) }]
  }
  function cancel() {
    clearTimeout(timer)
    ctrl?.abort()
    ctrl = null
  }
  const report = (msg) => ($('[data-stack-report]').textContent = msg)
  function refresh() {
    cancel()
    result = null
    $('.primary').disabled = true
    $('#formerror').textContent = ''
    $('[data-stack-clip]').hidden = true
    report('正在计算…')
    let edits
    try {
      edits = steps()
    } catch (e) {
      report(e.message)
      return
    }
    if (!form.checkValidity()) {
      report('请检查参数')
      return
    }
    const job = (ctrl = new AbortController())
    timer = setTimeout(async () => {
      try {
        const ready = await makePhotoPreview(doc, job.signal, edits)
        if (closed || job.signal.aborted) return
        result = ready
        const s = result.session.stack
        const issue = $('[data-stack-clip]')
        if (s.clipped?.some((n) => n > 0) || s.warning) {
          issue.hidden = false
          issue.textContent =
            (s.warning || '') +
            (s.clipped?.some((n) => n > 0)
              ? '已剪切暗部 ' +
                s.clipped[0].toLocaleString() +
                '、亮部 ' +
                s.clipped[1].toLocaleString() +
                ' 个通道样本。请调整增益或偏移量。'
              : '')
        }
        report(
          s.mode === 'none'
            ? '源图层已恢复'
            : s.observations + ' 张照片 · ' + s.count.toLocaleString() + ' 个像素',
        )
        $('.primary').disabled = false
        view.draw()
      } catch (e) {
        if (!job.signal.aborted) {
          report('未应用')
          $('#formerror').textContent = e.message
        }
      }
    }, 190)
  }
  showDialog(
    '堆栈模式',
    html,
    '确定',
    () => {
      check(result && JSON.stringify(steps()) === JSON.stringify(result.steps), '请等待最新预览')
      apply(result.steps, '堆栈模式 · ' + stackLabels[result.session.stack.mode], null, result)
      showUpper('properties')
    },
    (el) => {
      form = el
      const prior = $('[name=before]')
      view = linkedCanvas([$('.photoView canvas')], doc, {
        draw(ctx) {
          if (!result || prior.checked) before ??= displayCanvas(doc, renderDocument(doc))
          ctx.drawImage(!result || prior.checked ? before : result.preview, 0, 0)
        },
      })
      $('[data-fit]').onclick = () => view.focus()
      $('[data-actual]').onclick = () => view.scale(1)
      form.addEventListener('input', (e) => (e.target === prior ? view.draw() : refresh()))
      onDialogClose(form, () => {
        closed = true
        cancel()
        view.close()
      })
      refresh()
    },
  )
}
