import { onDialogClose, showDialog, choose, field, options, escape } from './ui.js'
import { duotoneControls, duotoneSettings } from './duotone-panel.js'
import { flatControls, flatSettings } from './mode-flat-panel.js'
import { profileTitle } from './profile-panel.js'
import { profileList } from '../core/color-profile.js'
import { profileLoader, bindProfileSource, spaceLabel, usableProfiles } from './profile-source.js'
import { modeDepths, preparedMode, acceptMode } from '../core/mode-edit.js'
import { displayCanvas } from '../core/color-view.js'
import { openDocument, renderDocument, flatten } from '../core/document.js'
import { check, surface } from '../core/surface.js'
import { makeModeCopy } from './background-save.js'

const modes = {
  RGB: 'RGB 颜色',
  CMYK: 'CMYK 颜色',
  Lab: 'Lab 颜色',
  Grayscale: '灰度',
  Duotone: '双色调',
  Indexed: '索引颜色',
  Bitmap: '位图',
  Multichannel: '多通道',
}
const intents = { perceptual: '可感知', relative: '相对比色', saturation: '饱和度', absolute: '绝对比色' }
const toneLabels = {
  exposure: '曝光度和灰度系数',
  compress: '高光压缩',
  equalize: '直方图均衡化',
  local: '局部适应',
}
const tick = (key, label, on = false) =>
  `<label><input name="${key}" type="checkbox" ${on ? 'checked' : ''}>${label}</label>`
const numberField = (key, label, n, min, max, step = 'any') =>
  field(label, key, n, 'number', `min="${min}" max="${max}" step="${step}"`)
const nameOf = (p) => p.title || p.name
function miniature(d, recompose = false) {
  const source = renderDocument(recompose ? { ...d, recompose: true } : d)
  const scale = Math.min(1, 880 / d.width, 840 / d.height)
  const out = surface(Math.max(1, Math.round(d.width * scale)), Math.max(1, Math.round(d.height * scale)))
  const g = out.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(source, 0, 0, out.width, out.height)
  return displayCanvas(d, out)
}
export function modePanel(shortcut, { tab: tab, newTab, apply, download }) {
  const d = tab.doc
  check(d.compatibility.editable, '只读原稿请先复制合成图像')
  const choices = { ...modes }
  let mode = choices[shortcut] ? shortcut : choices[d.mode] ? d.mode : 'RGB'
  let depth = Number(shortcut) || Math.max(d.depth, 8)
  if (Number(shortcut) && !modeDepths[mode].includes(depth)) mode = 'RGB'
  let form, result, command, controller, timer
  let imported = new Map()
  const html = `<div class="profileSplit modeConversion">
    <section class="proofSample">
      <div class="proofImage"><canvas></canvas><div><span>原图</span><span data-side>转换预览</span></div></div>
      <input type="range" min="0" max="1000" value="420" aria-label="左右拖动对照颜色" name="split">
      <div class="modeDetails"><span data-report role="status"></span>${tick('stack', '重算图层')}</div>
    </section>
    <section class="proofFields">
      <div class="proofSource"><span>${escape(d.mode)} / ${d.depth} 位　·　${flatten(d.layers).length} 层</span><b>${escape(profileTitle(d))}</b></div>
      ${choose('颜色模式', 'mode', choices, mode)}
      ${choose('通道位深', 'depth', {}, '')}
      <div data-source hidden>${field('源通道', 'channels', d.plates?.length >= 3 ? '1,2,3' : '1')}<div class="note">从 1 开始，按灰度、RGB 或 CMYK 顺序填写，原色版另存。</div></div>
      <div data-icc class="modeFields">
        ${choose('目标空间', 'profile', {}, '')}
        <div class="proofLoad">${tick('black', '黑场补偿', true)}${profileLoader}</div>
        ${choose('渲染意图', 'intent', intents, 'relative')}
      </div>
      <div data-hdr class="modeFields" hidden>
        ${choose('HDR 调整', 'toning', toneLabels, 'exposure')}
        <div class="modeGrid">${numberField('exposure', '曝光度', 0, -32, 32)}${numberField('gamma', '灰度系数', 1, 0.1, 10)}${numberField('strength', '强度', 1, 0, 4)}${numberField('radius', '半径', 32, 1, 500, 1)}${numberField('detail', '细节', 1, 0, 4)}</div>
      </div>
      ${flatControls(d)}
      ${duotoneControls()}
      <div class="modeChecks">${tick('dither', '8 位仿色')}${tick('flatten', '合并图层')}${tick('copy', '新建副本')}</div>
      <div class="note" data-note></div>
    </section>
  </div>`
  showDialog(
    '颜色模式与位深',
    html,
    '转换',
    () => {
      check(result && command && tab.doc === d, '请等待预览完成')
      const label = `转换为 ${result.mode} / ${result.depth} 位`
      if (form.elements.copy.checked)
        return void newTab(
          result,
          tab.name.replace(/\.[^.]+$/, '') +
            ' · ' +
            result.mode +
            ' ' +
            result.depth +
            (result.psb ? '.psb' : '.psd'),
          undefined,
          label,
          true,
        )
      const action = Object.defineProperty({ ...command }, preparedMode, { value: result })
      apply(action, label, command.flatten ? null : tab.selected)
    },
    setup,
  )
  function setup(el) {
    form = el
    const f = el.elements,
      q = (s) => el.querySelector(s),
      ok = q('[type=submit]'),
      message = q('#formerror')
    const canvas = q('canvas'),
      g = canvas.getContext('2d'),
      report = q('[data-report]')
    const before = miniature(d)
    canvas.width = before.width
    canvas.height = before.height
    let after = before
    const draw = () => {
      const w = canvas.width,
        h = canvas.height,
        x = Math.round((w * Number(f.split.value)) / 1000)
      g.clearRect(0, 0, w, h)
      if (x) g.drawImage(before, 0, 0, x, h, 0, 0, x, h)
      if (x < w) g.drawImage(after, x, 0, w - x, h, x, 0, w - x, h)
      if (x && x < w) {
        g.fillStyle = '#ffffffcc'
        g.fillRect(x, 0, Math.max(1, w / 400), h)
      }
    }
    const refresh = () => {
      const stack = result && !f.stack.disabled && f.stack.checked
      q('[data-side]').textContent = stack ? '重算图层' : '转换预览'
      after = result ? miniature(result, stack) : before
      draw()
    }
    function targets() {
      mode = f.mode.value
      const depths = mode === 'Duotone' ? [d.mode === 'Duotone' ? d.depth : 8] : modeDepths[mode]
      if (!depths.includes(depth)) depth = depths.at(-1)
      f.depth.innerHTML = options(Object.fromEntries(depths.map((v) => [v, v + ' 位/通道'])), String(depth))
      const keep =
        mode === d.mode
          ? '保留当前配置'
          : mode === 'CMYK'
            ? '通用分色 · 无配置'
            : mode === 'Grayscale'
              ? '标准灰度 · sGray'
              : '标准 RGB · sRGB'
      const iccs = profileList().filter((p) => p.mode === mode && p.canOutput && p.canInput)
      const all = { auto: keep, ...Object.fromEntries(iccs.map((p) => [p.id, nameOf(p)])) }
      for (const [key, p] of imported) if (p.mode === mode) all[key] = spaceLabel(key, p)
      f.profile.innerHTML = options(all, 'auto')
      q('[data-icc]').hidden = !['RGB', 'CMYK', 'Grayscale'].includes(mode)
      q('[data-source]').hidden = d.mode !== 'Multichannel'
    }
    function condition(key, visible) {
      f[key].disabled = !visible
      f[key].closest('label').hidden = !visible
    }
    const inks = duotoneSettings(d, el, schedule, download)
    const flat = flatSettings(d, el, schedule, condition)
    function settings() {
      const fixed = flat.show(mode)
      depth = Number(f.depth.value)
      const lower = d.depth === 32 && depth < 32
      const local = f.toning.value === 'local'
      q('[data-hdr]').hidden = !lower
      condition('strength', lower && f.toning.value !== 'exposure')
      condition('radius', lower && local)
      condition('detail', lower && local)
      for (const key of ['exposure', 'gamma']) f[key].disabled = !lower
      f.dither.disabled = depth !== 8 || fixed
      f.dither.closest('label').hidden = fixed
      f.stack.disabled = f.flatten.checked || d.fixedChannels || d.flattened
      f.copy.disabled = f.flatten.checked
      if (f.flatten.checked) f.copy.checked = true
      const notes = []
      if (f.flatten.checked) notes.push('副本只保留可见合成图与附加通道。')
      else notes.push('保留图层，混合与样式在新模式下可能变化。')
      if (mode === 'CMYK' && f.profile.value === 'auto' && !(d.mode === 'CMYK' && d.profile?.canOutput))
        notes.push('通用分色为近似值，印刷请载入目标 ICC。')
      if (lower) notes.push('高光映射不可逆，请保留 32 位原稿。')
      const op = {
        op: 'convertMode',
        mode,
        depth,
        flatten: f.flatten.checked,
        dither: !fixed && depth === 8 && f.dither.checked,
        intent: f.intent.value,
        black: f.black.checked,
      }
      if (imported.has(f.profile.value)) op.profileData = imported.get(f.profile.value).bytes
      else if (f.profile.value !== 'auto') op.profile = f.profile.value
      if (lower) {
        op.toning = f.toning.value
        for (const k of ['exposure', 'gamma', 'radius', 'strength', 'detail'])
          if (!f[k].disabled) op[k] = f[k].valueAsNumber
      }
      if (d.mode === 'Multichannel' && mode !== 'Multichannel')
        op.sourceChannels = f.channels.value
          .trim()
          .split(/[,，\s]+/)
          .map((v) => Number(v) - 1)
      flat.add(op, notes)
      inks.add(op, notes)
      q('[data-note]').textContent = notes.join('')
      return op
    }
    function stop() {
      clearTimeout(timer)
      controller?.abort()
    }
    function schedule(delay = 150) {
      stop()
      controller = new AbortController()
      const signal = controller.signal
      message.textContent = ''
      result = command = null
      ok.disabled = true
      const op = settings()
      ok.textContent = f.copy.checked ? '创建副本' : '转换'
      if (
        mode !== 'Duotone' &&
        mode === d.mode &&
        depth === d.depth &&
        !op.flatten &&
        f.profile.value === 'auto'
      ) {
        report.textContent = '请选择新的模式或位深'
        refresh()
        return
      }
      report.textContent = '正在转换并读回…'
      timer = setTimeout(async () => {
        try {
          const data = await makeModeCopy(d, signal, op)
          if (signal.aborted) return
          result = acceptMode(d, op, data.bytes, { openDocument, flatten }, data.source)
          refresh()
          flat.swatches(result)
          command = op
          report.textContent = `${result.conversion.layers} 层 · ${result.plates?.length ?? 0} 个附加通道 · ${(data.bytes.length / 1048576).toFixed(2)} MiB`
          report.dataset.worker = String(data.worker)
          ok.disabled = false
        } catch (e) {
          if (signal.aborted) return
          message.textContent = e.message
          report.textContent = '转换未完成'
          result = null
          refresh()
        }
      }, delay)
    }
    const cancelLoad = bindProfileSource(q('[data-icc]'), {
      begin() {
        stop()
        command = null
        ok.disabled = true
        message.textContent = ''
      },
      loaded(profiles) {
        const next = usableProfiles(profiles)
        const key = next.has(mode) ? mode : next.keys().next().value
        const p = next.get(key)
        check(['RGB', 'Grayscale', 'CMYK'].includes(p.mode), '请选择 RGB、灰度或 CMYK 配置文件')
        imported = next
        f.mode.value = p.mode
        targets()
        f.profile.value = key
        schedule(0)
      },
      failed(e) {
        message.textContent = e.message
        report.textContent = '未载入颜色配置'
      },
    })
    el.oninput = ({ target }) => {
      if (target.type === 'file') return
      if (target === f.split) return draw()
      if (target === f.stack) return refresh()
      if (target === f.copy) {
        ok.textContent = target.checked ? '创建副本' : '转换'
        return
      }
      cancelLoad()
      if (target === f.mode) targets()
      schedule()
    }
    onDialogClose(el, stop)
    targets()
    draw()
    schedule(0)
  }
}
