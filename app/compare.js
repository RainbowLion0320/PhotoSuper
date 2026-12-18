import { compareDocument } from '../core/audit.js'
import { previewState, restorableText } from '../core/preview-source.js'
import { options, escape } from './ui.js'
import { icon } from './icons.js'
import { matchLocalFonts } from './local-fonts.js'
import { usedFonts } from '../core/migration.js'
import { flatten } from '../core/document.js'

export function proofPanel({ doc, name, tabs, download, source, useLayers }) {
  const choices = {}
  if (
    doc.original &&
    doc.versionInfo?.hasRealMergedData !== false &&
    !doc.missingLayers &&
    doc.layers.some((l) => l.source != null)
  )
    choices.layers = '原稿内嵌图与分层重绘'
  if (doc.original && (doc.dirty || doc.conversion || doc.inputOriginal)) choices.edits = '原稿与当前编辑'
  choices.save = '当前预览与保存读回'
  if (!doc.missingLayers && flatten(doc.layers).some(l => l.vectorFill))
    choices.shapes = '形状与填充重绘检查'
  tabs.forEach((t, i) => {
    if (t.doc !== doc && t.doc.width === doc.width && t.doc.height === doc.height)
      choices['other' + i] = '对照文档 · ' + t.name
  })
  const box = document.createElement('dialog')
  box.className = useLayers ? 'proofPanel rebuildPanel' : 'proofPanel'
  const title = useLayers ? '按图层重建预览' : '对照检查'
  const missing = useLayers ? restorableText(doc) : []
  const inferred = missing.some(l => l.text.implicitSize) ? ' 未指定的字号按 12 磅显示。' : ''
  const nearEdge = missing.some(({ text: t }) =>
    t.transform[4] < 0 || t.transform[5] <= 0 || t.transform[4] >= doc.width || t.transform[5] > doc.height)
  if (missing.length) box.classList.add('withType')
  box.setAttribute('aria-label', title)
  box.innerHTML = `<div class="dialog-title">${title} <button data-close aria-label="关闭">${icon('X')}</button></div>
    <div class="formbody">
    <div class="row"><select ${useLayers ? 'hidden' : ''} aria-label="对照来源" name="source">${options(choices, source ?? Object.keys(choices)[0])}</select>
    <div class="channelTabs">${useLayers
        ? '<button data-mode="before">原预览</button><button data-mode="wipe">左右对比</button><button data-mode="after" aria-pressed="true">图层预览</button>'
        : '<button data-mode="wipe" aria-pressed="true">滑动对照</button><button data-mode="delta">差异 ×4</button>'}
      <button data-mode="zoom">${useLayers ? '实际大小' : '原大'}</button></div></div>
    <div class="proofScene checked"><div class="proofPair"><canvas></canvas><span></span></div></div>
    <div class="row proofLegend"><b></b><input type="range" aria-label="对照分界" min="0" max="1000" value="500"><b></b></div>
    ${missing.length ? `<div class="proofType">
      <label><input type="checkbox" name="restoreText">补绘缺失文字（${missing.length} 层）</label>
      <select name="placement" aria-label="补绘文字位置" hidden>
        <option value="keep">保留原位置</option><option value="fit">移入画布</option>
      </select></div>` : ''}
    <div class="proofStats" role="status"></div>
    <div class="note">${useLayers
        ? missing.length
          ? (nearEdge ? '文字基线靠近或超出画布。「移入画布」只调整被裁的字，放不下时等比缩小。'
            : '使用本机字体重绘。请核对字形和位置，再另存副本。') + inferred
          : '保留原有图层，可撤销本次操作。建议另存副本，保留原稿。'
        : '统计黑底与白底上的可见差异，透明度单独检查。重绘结果受字体、色彩配置和效果实现影响。本机读回无法证明 Photoshop 可继续编辑。'}</div>
    <div class="warn" hidden></div></div><div class="actions">
    ${useLayers
      ? '<button data-close>取消</button><button data-use-layers class="primary" disabled>使用图层预览</button>'
      : '<button data-export>导出差异 PNG</button><button data-close class="primary">完成</button>'}</div>`
  const q = (sel) => box.querySelector(sel)
  document.body.append(box)
  box.querySelectorAll('[data-close]').forEach((button) => (button.onclick = () => box.close()))
  const scene = q('.proofScene'),
    canvas = q('canvas'),
    pair = q('.proofPair'),
    pos = q('input[type=range]'),
    typeCheck = q('[name=restoreText]'),
    placement = q('[name=placement]')
  const restoreChoice = () => typeCheck?.checked ? (placement.value === 'fit' ? 'fit' : true) : false
  let current = null,
    delta = false,
    actual = false
  const action = q(useLayers ? '[data-use-layers]' : '[data-export]')
  const note = q('.note').textContent
  // Keep the split position independent of the two full-image views.
  let view = useLayers ? 'after' : 'wipe'
  if (useLayers) q('.proofLegend').hidden = true
  function draw() {
    if (!current) return
    const { a, b, difference } = current
    const factor = actual ? 1 : Math.min(scene.clientWidth / a.width, scene.clientHeight / a.height)
    const width = Math.max(1, Math.round(factor * a.width)),
      height = Math.max(1, Math.round(factor * a.height))
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, width, height)
    const fraction = view === 'after' ? 0 : view === 'before' ? 1 : +pos.value / 1000
    const tx = Math.round(fraction * width)
    const marker = q('.proofPair span')
    marker.hidden = delta || fraction === 0 || fraction === 1
    marker.style.left = tx + 'px'
    ctx.imageSmoothingQuality = 'high'
    if (delta) ctx.drawImage(difference, 0, 0, width, height)
    else {
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, 0, tx, height)
      ctx.clip()
      ctx.drawImage(a, 0, 0, width, height)
      ctx.restore()
      ctx.save()
      ctx.beginPath()
      ctx.rect(tx, 0, width - tx, height)
      ctx.clip()
      ctx.drawImage(b, 0, 0, width, height)
      ctx.restore()
    }
    pos.disabled = delta
    if (useLayers) {
      for (const mode of ['before', 'wipe', 'after'])
        q('[data-mode=' + mode + ']').setAttribute('aria-pressed', String(mode === view))
      q('.proofLegend').hidden = view !== 'wipe'
      pair.style.cursor = view === 'wipe' ? 'ew-resize' : 'default'
      const state = previewState(doc)
      q('.proofStats').textContent = current.placement?.outside
        ? current.placement.outside + ' 个文字层完全在画布外。选择「移入画布」可显示。'
        : current.placement?.clipped ? '有 ' + current.placement.clipped + ' 个文字层被裁切。可选择「移入画布」。'
        : current.placement?.moved ? '已将 ' + current.placement.moved + ' 个文字层移入画布，请核对位置。'
        : typeCheck?.checked ? '已按原位置重绘缺失文字，请核对画面。'
        : typeCheck ? '未勾选时，缺少画面的文字不会显示。'
        : state === 'missing' ? '文件缺少预览，可以用图层生成。'
        : !current.metrics.changed ? '两个画面一致，无需重建。'
          : view === 'wipe' ? '拖动分界线，检查文字和效果。'
            : state === 'matte' ? '放大查看半透明边缘，检查白边是否消失。'
            : state === 'paper' ? '原预览带白底，图层预览保留透明区域。'
            : view === 'before' ? '这是原预览。选择「图层预览」查看重建效果。'
              : '请核对文字和效果。选择「左右对比」可拖动分界线。'
      q('[data-mode=zoom]').textContent = actual ? '适合窗口' : '实际大小'
    } else {
      q('[data-mode=delta]').setAttribute('aria-pressed', String(delta))
      q('[data-mode=wipe]').setAttribute('aria-pressed', String(!delta))
    }
    q('[data-mode=zoom]').setAttribute('aria-pressed', String(actual))
  }
  function separator(e) {
    if (delta || view !== 'wipe') return
    const rect = pair.getBoundingClientRect()
    pos.value = String(Math.round(((e.clientX - rect.left) * 1000) / rect.width))
    draw()
  }
  pair.onpointerdown = (e) => {
    pair.setPointerCapture(e.pointerId)
    separator(e)
  }
  pair.onpointermove = (e) => {
    if (pair.hasPointerCapture(e.pointerId)) separator(e)
  }
  pos.oninput = draw
  box.querySelectorAll('[data-mode]').forEach(
    (el) =>
      (el.onclick = () => {
        if (el.dataset.mode === 'zoom') actual = !actual
        else if (useLayers) view = el.dataset.mode
        else delta = el.dataset.mode === 'delta'
        draw()
      }),
  )
  function run() {
    const choice = q('select').value
    if (!useLayers) q('.note').textContent = choice === 'shapes'
      ? '比较正常合成与按路径、填充、描边重绘的结果。检查编辑形状后可能出现的差异，原稿保持不变。'
      : note
    const restoreText = restoreChoice()
    if (placement) {
      placement.hidden = !restoreText
      if (!restoreText) placement.value = 'keep'
    }
    current = null
    canvas.width = 1
    q('.proofPair span').hidden = true
    action.disabled = true
    q('.warn').hidden = true
    q('.proofStats').textContent = '正在从图层重新计算…'
    requestAnimationFrame(() => {
      if (!box.open || q('select').value !== choice || restoreChoice() !== restoreText) return
      try {
        const other = choice.startsWith('other') ? tabs[+choice.slice(5)] : null
        current = useLayers
          ? compareDocument(doc, { kind: 'rebuild', difference: false, restoreText })
          : compareDocument(doc, { kind: other ? 'compare' : choice, other: other?.doc })
        const { metrics: m, structure, labels } = current
        const legend = box.querySelectorAll('.proofLegend b')
        legend[0].textContent = other ? name : labels[0]
        legend[1].textContent = other ? other.name : labels[1]
        if (useLayers) {
          action.disabled = !restoreText && previewState(doc) !== 'missing' && !m.changed
          draw()
          return
        }
        const fields = [
          ...(current.shapes ? [['可见形状及填充', current.shapes.visible]] : []),
          ['完全一致', ((1 - m.changed / m.pixels) * 100).toFixed(3) + '%'],
          ['误差 > 2', m.affected.toLocaleString() + ' px'],
          ['通道最大误差', m.max + ' / 255'],
          ['平均颜色误差', m.mae.toFixed(3)],
          ...(structure ? [['结构差异', structure.count]] : []),
        ]
        q('.proofStats').innerHTML = fields
          .map(([label, v]) => `<div>${label}<strong>${escape(v)}</strong></div>`)
          .join('')
        action.disabled = false
        draw()
      } catch (e) {
        q('.proofStats').textContent = ''
        q('.warn').hidden = false
        q('.warn').textContent = e.message
      }
    })
  }
  q('select').onchange = run
  if (typeCheck) typeCheck.onchange = placement.onchange = run
  if (useLayers) action.onclick = () => {
    if (!current || action.disabled) return
    box.close()
    useLayers(restoreChoice())
  }
  else action.onclick = () =>
    current?.difference.toBlob(async (blob) => {
      try {
        if (!blob) throw new Error('差异图导出失败')
        await download(name.replace(/\.[^.]*$/, '') + ' - 差异.png', blob, 'image/png')
      } catch (e) {
        q('.warn').hidden = false
        q('.warn').textContent = e.message
      }
    })
  box.onclose = () => {
    box.remove()
    current = null
    window.removeEventListener('resize', draw)
  }
  window.addEventListener('resize', draw)
  box.showModal()
  run()
  if (missing.length) {
    const names = usedFonts({ layers: missing })
    matchLocalFonts(names).then((matches) => {
      if (!box.open) return
      const absent = names.filter(name => matches.get(name)?.status === 'missing')
      if (absent.length) {
        const label = absent.length === 1 ? absent[0] : absent[0] + ' 等 ' + absent.length + ' 款字体'
        q('.note').textContent += ' 本机缺少 ' + label + '。补绘使用替代字形，仍保留原字体名。'
      }
      if (typeCheck.checked) run()
    }).catch(() => {
      if (box.open) q('.note').textContent += ' 未能确认本机字体，请核对字形。'
    })
  }
}
