import { iccFile, profileList, profileOf, checkWorkingProfile, renderProfile } from '../core/color-profile.js'
import { inkPreview } from '../core/ink-preview.js'
import { profileLoader, bindProfileSource, spaceLabel, usableProfiles } from './profile-source.js'
import { displayCanvas, proofSettings, sourceProfile, transformCanvas } from '../core/color-view.js'
import { check, surface } from '../core/surface.js'
import { snapshot, applyOperation, renderDocument } from '../core/document.js'
import { choose, escape, showDialog, toast } from './ui.js'

let sessionInk
export const openProfileOptions = () => ({ workingProfile: sessionInk })
const intents = { perceptual: '可感知', relative: '相对比色', saturation: '饱和度', absolute: '绝对比色' }
const names = {
  assign: '指定配置文件',
  working: 'CMYK 工作空间',
  convert: '转换为配置文件',
  proof: '自定校样条件',
}
const modes = { RGB: 'RGB', Grayscale: '灰度', CMYK: 'CMYK' }
const label = (p) => p?.title || p?.name || '未标记'
const tick = (name, title, value) =>
  `<label><input type="checkbox" name="${name}" ${value ? 'checked' : ''}>${title}</label>`
export const profileTitle = (d) =>
  d.profileIssue
    ? '配置文件异常'
    : d.profile
      ? label(d.profile)
      : d.mode === 'CMYK' && d.workingProfile
        ? '临时 · ' + label(d.workingProfile)
        : '未标记' + (d.mode === 'RGB' ? ' · sRGB' : d.mode === 'Grayscale' ? ' · sGray' : '')
const previous = (t) =>
  t.proofOptions || { profile: 'srgb', intent: 'relative', black: true, warningColor: '#ff14d9', strength: 1 }
function setProof(t, o, refresh) {
  const active = o.enabled || o.gamut
  const config = active ? proofSettings(o) : null
  if (config?.preserveNumbers)
    check(config.profile.mode === sourceProfile(t.doc).mode, '保留色值需要匹配来源和目标的色彩模式')
  t.proofOptions = o
  t.proof = config
  t.proofError = null
  refresh()
}
export function proofTag(t) {
  if (!t.proof) return ''
  return (t.proof.gamut ? '色域警告' : '校样') + ' · ' + label(t.proof.profile)
}
export function profilePanel(action, { tab: t, newTab, apply, refresh }) {
  const d = t.doc,
    opts = previous(t)
  if (action === 'toggle' || action === 'gamut') {
    const o = { ...opts }
    if (action === 'gamut') o.gamut = !o.gamut
    else o.enabled = !o.enabled
    setProof(t, o, refresh)
    toast(
      (action === 'gamut'
        ? '色域警告' + (o.gamut ? '已打开' : '已关闭')
        : '校样颜色' + (o.enabled ? '已打开' : '已关闭')) + (t.proof ? ' · ' + label(t.proof.profile) : ''),
    )
    return
  }
  const proof = action === 'proof',
    working = action === 'working',
    assign = action === 'assign' || working
  check(proof || d.compatibility.editable, '此文档当前只读，仍可校样')
  if (working) checkWorkingProfile(d)
  const mode = d.mode === 'Indexed' ? 'RGB' : d.mode === 'Duotone' ? 'Grayscale' : d.mode
  const choices = Object.fromEntries(
    profileList()
      .filter((p) =>
        assign ? p.mode === mode && p.canInput && (!working || p.canOutput) : p.canInput && p.canOutput,
      )
      .map((p) => [p.id, modes[p.mode] + '　' + label(p)]),
  )
  if (assign) choices.none = working ? '通用分色 · 不指定印刷配置' : '不对此文档进行色彩管理'
  const current = renderProfile(d)
  const custom =
    proof && opts.profileData
      ? iccFile(opts.profileData)
      : assign && current && !current.id && !d.profileIssue
        ? current
        : null
  let imported = new Map()
  if (custom) {
    choices.custom = label(custom)
    imported.set('custom', custom)
  }
  if (working && sessionInk) choices.session = '会话默认　' + label(sessionInk)
  const selected = proof
    ? custom
      ? 'custom'
      : opts.profile
    : assign
      ? current?.id || (custom ? 'custom' : working ? 'none' : Object.keys(choices)[0])
      : d.mode === 'Grayscale'
        ? 'sgray'
        : d.profile?.id === 'srgb'
          ? 'display-p3'
          : 'srgb'
  let command, workingTarget
  const scope = { current: '仅当前文档', remember: '也用于本次会话后续打开的未标记稿' }
  if (sessionInk) scope.clear = '清除会话默认值'
  const targetName = proof ? '模拟设备' : working ? '本次使用' : assign ? '配置文件' : '目标空间'
  const body = `<div class="profileSplit">
 <section class="proofSample">
 <div class="proofImage"><canvas></canvas><div><span>当前</span><span>预览</span></div></div>
 <input type="range" aria-label="拖动对比当前和预览" min="0" max="1000" value="420" name="split">
 <div class="note">拖动滑块查看同一位置的色彩变化</div>
 </section>
 <section class="proofFields">
 <div class="proofSource"><span>源空间　${escape(d.mode)} / ${d.depth} 位</span>
 <b title="${escape(d.profile?.name || '')}">${escape(profileTitle(d))}</b></div>
 ${choose(targetName, 'target', choices, selected)}
 <div class="proofLoad"><span class="note" data-description></span>
 ${profileLoader}</div>
 ${working ? choose('应用范围', 'scope', scope, 'current') : ''}
 ${assign ? '' : choose('渲染意图', 'intent', intents, proof ? opts.intent : 'relative') + tick('black', '黑场补偿', !proof || opts.black !== false)}
 ${
   proof
     ? tick('paper', '模拟纸张颜色', opts.paper) +
       tick('preserveNumbers', '保留颜色数值', opts.preserveNumbers) +
       `<div class="proofWarning">${tick('gamut', '色域警告', opts.gamut)}
 <input aria-label="警告颜色" type="color" name="warningColor" value="${escape(opts.warningColor)}">
 <input aria-label="警告不透明度" type="range" min="0" max="100" name="strength" value="${Math.round(opts.strength * 100)}"></div>`
     : assign
       ? ''
       : tick('flatten', '在新文档中合并后转换', false)
 }
 <div class="note" data-hint></div>
 </section></div>`
  showDialog(
    names[action],
    body,
    proof ? '打开校样' : working ? '应用' : assign ? '指定' : '转换',
    ({ scope }) => {
      check(command, '请先选择有效的配置文件')
      if (working && scope === 'remember') check(workingTarget, '请选择要用于后续文档的配置')
      if (proof) return setProof(t, command, refresh)
      if (command.flatten) {
        const dest = snapshot(d)
        applyOperation(dest, command)
        return newTab(
          dest,
          t.name.replace(/\.[^.]+$/, '') + ' · ' + dest.mode + (dest.psb ? '.psb' : '.psd'),
          undefined,
          names.convert,
          true,
        )
      }
      if (command.action !== 'session')
        apply(
          command,
          command.action === 'discard'
            ? '移除配置文件'
            : command.action === 'resetWorking'
              ? '恢复通用分色'
              : names[action],
          t.selected,
        )
      if (working && scope !== 'current') {
        sessionInk = scope === 'remember' ? workingTarget : undefined
        toast(sessionInk ? '会话默认 · ' + label(sessionInk) : '已清除本次会话的默认印刷配置')
      }
    },
    (form) => {
      const find = (s) => form.querySelector(s),
        f = form.elements
      const error = find('#formerror'),
        ok = find('[type=submit]'),
        canvas = find('canvas')
      const scale = Math.min(1, 800 / d.width, 750 / d.height)
      const mini = surface(
        Math.max(1, Math.round(scale * d.width)),
        Math.max(1, Math.round(scale * d.height)),
      )
      const preview = assign && mode === 'CMYK' ? inkPreview(d, mini.width, mini.height) : null
      if (!preview) {
        const ctx = mini.getContext('2d')
        ctx.imageSmoothingQuality = 'high'
        ctx.drawImage(renderDocument(d), 0, 0, mini.width, mini.height)
      }
      canvas.width = mini.width
      canvas.height = mini.height
      const old = preview ? preview(d.profileIssue ? null : current) : displayCanvas(d, mini),
        g = canvas.getContext('2d')
      let next = old,
        flatten = false
      function draw() {
        const x = Math.round((f.split.value * canvas.width) / 1000)
        g.clearRect(0, 0, canvas.width, canvas.height)
        if (x) g.drawImage(old, 0, 0, x, canvas.height, 0, 0, x, canvas.height)
        const w = canvas.width - x
        if (w) g.drawImage(next, x, 0, w, canvas.height, x, 0, w, canvas.height)
        if (x && w) {
          g.fillStyle = '#ffffffed'
          g.fillRect(x, 0, Math.max(1, canvas.width / 360), canvas.height)
        }
      }
      function update() {
        command = null
        error.textContent = ''
        ok.disabled = true
        next = old
        try {
          const value = f.target.value
          const custom = value === 'session' ? sessionInk : imported.get(value)
          const p = value === 'none' ? null : (custom ?? profileOf(value))
          const target = p ? (custom ? { profileData: p.bytes } : { profile: value }) : {}
          const desc = find('[data-description]'),
            hint = find('[data-hint]')
          desc.textContent = p
            ? 'ICC ' + p.version + ' · ' + p.mode + ' · ' + (p.bytes.length / 1024).toFixed(1) + ' KB'
            : working
              ? 'ICC、CSF 或带配置的 PSD / PSB'
              : '移除嵌入配置'
          desc.title = p?.name || ''
          const o = assign ? target : { ...target, intent: f.intent.value, black: f.black.checked }
          if (proof) {
            Object.assign(o, {
              paper: f.paper.checked,
              warningColor: f.warningColor.value,
              gamut: f.gamut.checked,
              strength: +f.strength.value / 100,
              enabled: true,
            })
            f.preserveNumbers.disabled = p.mode !== sourceProfile(d).mode || d.mode === 'CMYK'
            o.preserveNumbers = !f.preserveNumbers.disabled && f.preserveNumbers.checked
            hint.textContent = '校样只作用于当前文档的屏幕预览。保存 PSD 时不会写入警告色。'
            next = displayCanvas(d, mini, proofSettings(o))
            command = o
          } else if (working) {
            checkWorkingProfile(d, p)
            const scope = f.scope.value
            workingTarget = p
            hint.textContent =
              (scope === 'remember'
                ? '新打开的未标记 PSD 和 PSB 也会用此配置，退出后失效。'
                : scope === 'clear'
                  ? '后续打开的未标记稿将恢复通用分色。'
                  : sessionInk
                    ? '后续打开仍使用 ' + label(sessionInk) + '。'
                    : '仅本次打开有效。') + ' 保存时保留未标记状态。'
            ok.textContent =
              scope === 'remember'
                ? '应用并记住'
                : p
                  ? '使用此配置'
                  : d.workingProfile
                    ? '恢复通用分色'
                    : scope === 'clear'
                      ? '清除默认值'
                      : '请选择配置'
            if (!p && (scope === 'remember' || (!d.workingProfile && scope !== 'clear'))) return draw()
            next = preview(p)
            command = {
              op: 'colorProfile',
              action: p ? 'working' : d.workingProfile ? 'resetWorking' : 'session',
              ...target,
            }
          } else if (assign) {
            check(!p || (p.mode === mode && p.canInput), '配置文件必须与文档模式相同')
            hint.textContent = '保留像素数值。颜色外观可能改变。'
            command = { op: 'colorProfile', action: p ? 'assign' : 'discard', ...target }
            if (mode === 'CMYK') {
              hint.textContent += p ? ' 保存时嵌入此配置。' : ' 保存时移除嵌入配置。'
              if (p && !d.profile && !d.profileIssue)
                hint.textContent += '只想临时使用时请选择「编辑 → CMYK 工作空间」。'
              next = preview(p)
            } else next = displayCanvas({ ...d, profile: p, profileIssue: null }, mini)
            ok.textContent = p ? '指定' : '移除'
          } else {
            check(p.canInput && p.canOutput, '此配置文件不能作为转换输出')
            const required = p.mode !== d.mode || !['RGB', 'Grayscale'].includes(d.mode)
            f.flatten.disabled = required
            f.flatten.checked = required || flatten
            hint.textContent = required
              ? '此模式转换会在新标签页中生成合并副本。原文档和隐藏层保持不变。'
              : f.flatten.checked
                ? '新标签页仅包含合并后的可见像素，原文档保持不变。'
                : '保留分层并转换颜色。混合模式和可编辑效果可能导致外观变化。'
            hint.textContent += ' 左侧为合成图模拟。'
            ok.textContent = f.flatten.checked ? '转换副本' : '转换'
            if (d.depth === 32) check(p.mode !== 'CMYK', '请先将 32 位文档转为 16 位或 8 位')
            if (p.mode === 'CMYK' || d.depth === 32) next = displayCanvas(d, mini, proofSettings(o))
            else
              next = displayCanvas(
                { ...d, mode: p.mode, profile: p, profileIssue: null },
                transformCanvas(mini, 8, sourceProfile(d), p, o),
              )
            command = { op: 'colorProfile', action: 'convert', ...o, flatten: f.flatten.checked }
          }
          ok.disabled = false
        } catch (e) {
          command = null
          error.textContent = e.message
        }
        draw()
      }
      const cancelLoad = bindProfileSource(find('.proofLoad'), {
        mode: assign ? mode : undefined,
        begin() {
          ok.disabled = true
          command = null
          error.textContent = ''
        },
        loaded(profiles) {
          const next = usableProfiles(profiles, assign ? mode : undefined, !assign || working)
          const preferred = proof ? 'CMYK' : mode
          const key = next.has(preferred) ? preferred : next.keys().next().value
          for (const option of [...f.target.options]) if (imported.has(option.value)) option.remove()
          imported = next
          for (const [space, p] of next) f.target.add(new Option(spaceLabel(space, p), space))
          f.target.value = key
          update()
        },
        failed(e) {
          command = null
          ok.disabled = true
          error.textContent = e.message
        },
      })
      form.oninput = (e) => {
        if (e.target.type === 'file') return
        if (e.target === f.split) return draw()
        cancelLoad()
        if (e.target === f.flatten) flatten = f.flatten.checked
        update()
      }
      update()
    },
  )
}
