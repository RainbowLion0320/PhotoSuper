import { icon } from './icons.js'
import { field, choose } from './ui.js'
import { projectionNames } from './align-panel.js'
import { stackControls, stackFields } from './stack-panel.js'
import { pairEditor } from './align-points.js'
import { photoMethods, toneMethods } from '../core/combine.js'
import { responseNames } from '../core/hdr-response.js'
import { profileList } from '../core/color-profile.js'
import { check } from '../core/surface.js'

const btn = (key, title, ico = '') =>
  `<button type="button" data-combine="${key}" title="${title}" aria-label="${title}">${ico ? icon(ico, 15) : title}</button>`
const toggle = (key, label, checked = false) =>
  `<label><input type="checkbox" name="${key}" ${checked ? 'checked' : ''}>${label}</label>`
const num = (key, title, value, min, max, step = 'any') =>
  field(title, key, value, 'number', `min="${min}" max="${max}" step="${step}"`)
const rgb = () =>
  Object.fromEntries(
    profileList()
      .filter((p) => p.mode === 'RGB')
      .map((p) => [p.id, p.title]),
  )
export const mergeMix = (m) => ['panorama', 'focus', 'exposure'].includes(m)
const targets = { auto: '跟随原始位深', 8: '8 位 / 通道', 16: '16 位 / 通道', 32: '32 位 / 通道' }
const hdr = () => `<div class="mixFields" data-when="hdr">
  <div class="photoControl">曝光与响应</div>
  ${toggle('exif', '从 EXIF 读取曝光', true)}
  ${choose('响应曲线', 'response', responseNames, 'auto')}
  <div data-when="power">${num('power', '伽马', 2.2, 0.1, 10)}</div>
  <div class="photoRow">${btn('loadCurve', '载入曲线…')}${btn('saveCurve', '保存曲线…')}<input type="file" data-curve-input accept=".json" hidden></div>
  <div data-curve-name class="note" hidden></div>
  ${toggle('manualBase', '手动指定基准曝光')}
  <div data-when="base">${num('base', '基准档数', 0, -64, 64)}</div>
  ${toggle('deghost', '去除重影')}
  <div class="mixFields" data-when="deghost">
    ${num('threshold', '阈值 / 档', 0.65, 0.05, 6)}
    ${num('deghostFeather', '羽化 / px', 2, 0, 64, 1)}
    ${toggle('ghostChannel', '保留去重影区域为通道', true)}
  </div>
  <div class="mixFields" data-when="tone">
    <div class="photoControl">HDR 色调</div>
    ${choose('方法', 'toning', toneMethods, 'local')}
    ${num('exposure', '曝光度', 0, -32, 32)}
    ${num('gamma', '灰度系数', 1, 0.1, 10)}
    <div data-when="toneStrength">${num('toneStrength', '强度', 1, 0, 4)}</div>
    <div class="mixFields" data-when="toneLocal">
      ${num('toneRadius', '半径 / px', 32, 1, 500, 1)}
      ${num('detail', '细节', 1, 0, 4)}
    </div>
    ${toggle('keepRadiance', '内嵌 32 位辐射图', true)}
  </div>
  ${toggle('keepSources', '保留源图层', true)}
</div>`
export function combineMarkup(method) {
  return `<div class="photoPanel combinePanel">
 <section class="photoSource">
  <div class="photoRow"><b>源文件 <span data-count></span></b>${btn('files', '浏览…')}</div>
  <input type="file" data-source-input multiple hidden>
  <div class="photoRow">${btn('open', '添加打开的文档')}${btn('tab', '添加当前文档', 'FilePlus2')}</div>
  <div class="mixList"></div>
  <div class="photoRow mixTools">${btn('up', '上移', 'ChevronUp')}${btn('down', '下移', 'ChevronDown')}${btn('remove', '移除', 'Trash2')}${btn('clear', '清空')}</div>
  <div class="note" data-order>从下至上载入。可拖动排序。</div>
  <div data-when="hdr" class="mixFields">
   <div class="note">输入相对曝光档数，亮一档填 1。留空可读取拍摄信息或估计。</div>
   <div class="photoRow">${btn('useEV', '采用计算值')}${btn('resetEV', '重置')}</div>
  </div>
 </section>
 <section class="photoViewer">
  <div class="photoRow"><select data-view aria-label="预览内容"><option value="result">合并结果</option><option value="source">所选原片</option></select>${btn('fit', '适合')}${btn('actual', '100%')}</div>
  <div class="photoView"><canvas tabindex="0" aria-label="照片合并预览"></canvas>
   <div data-empty><span>${icon('ImagePlus', 34)}</span><strong>拖入照片或添加打开的文档</strong><small>支持 PSD、TIFF、PDF、相机 RAW 和常用照片</small></div>
  </div>${pairEditor}
  <div class="mixLight" data-working-light hidden>
   <canvas data-light-chart width="512" height="64" title="线性亮度的对数分布，从 −16 到 +16 档"></canvas>
   <label>预览曝光 <input type="range" min="-16" max="16" step=".1" value="0" data-light></label><button type="button" data-light-reset>0 EV</button>
  </div>
  <div class="photoProgress" role="status" aria-live="polite"><span data-photo-status></span><span data-mix-detail></span></div>
 </section>
 <section class="photoSettings">
  ${choose('合并方式', 'method', photoMethods, method)}
  ${choose('位深', 'depth', targets, method === 'hdr' ? '32' : 'auto')}
  ${choose('工作空间', 'profile', rgb(), 'srgb')}
  ${toggle('smart', '每张置入为智能对象', method === 'panorama')}
  <div class="note" data-when="smart">嵌入的原文件可能含隐藏图层及位置。</div>
  <div data-when="layers" class="mixFields">${toggle('asObject', '合并为一个智能对象')}</div>
  <div data-when="statistics">${stackControls()}</div>
  <div data-when="reference">${choose('参考照片', 'reference', { auto: '自动' }, 'auto')}</div>
  <div class="photoControl">${toggle('align', '自动对齐源图像', mergeMix(method))}</div>
  <div data-align data-when="align">
   ${choose('布局', 'projection', projectionNames, 'auto')}
   ${choose('精度', 'accuracy', { normal: '标准', fine: '精细', quick: '快速' }, 'normal')}
   ${choose('画布', 'extent', { bounds: '按图层边界', extend: '自动扩展', keep: '保留原尺寸', common: '仅公共区域' }, method === 'panorama' ? 'bounds' : 'keep')}
   <div data-when="curved" class="mixFields">${toggle('manualFov', '指定水平视角')}<div data-when="fov">${num('fov', '视角 °', 60, 10, 155)}</div></div>
   ${btn('points', '手动对应点…')}
  </div>
  <div data-when="center">${toggle('center', '按中心放置')}</div>
  <div data-when="mix" class="mixFields">
   <div class="photoControl">${toggle('blend', '混合图像', true)}</div>
   <div data-blend data-when="blend">
    <div data-when="seamless">${toggle('seamless', '匹配色调与颜色', method === 'panorama')}</div>
    ${num('feather', '羽化 / px', method === 'panorama' ? 12 : method === 'focus' ? 1.4 : 6, 0, 512)}
    <div data-when="focus">${num('radius', '分析半径', 3.6, 0.25, 200)}</div>
    <div data-when="strength">${num('strength', '强度', method === 'focus' ? 5 : 1, 0.1, 24)}</div>
    ${toggle('trim', '裁去透明边缘')}
   </div>
   ${toggle('fillEdges', '内容识别填充透明区域')}
  </div>
  ${hdr()}
  <div class="note" data-hint></div>
 </section></div>`
}
const hints = {
  layers: '每张文档使用当前合成图。置入智能对象可以保留原文件内容。',
  panorama: '可从不同视角的照片创建全景图。对齐失败时可手动指定对应点。',
  exposure: '按曝光质量综合选用各帧，结果由可编辑蒙版控制。',
  focus: '合并同一场景的不同对焦位置，保留清晰区域。',
  statistics: '双击结果智能对象可继续编辑源文件。保存时自动重新计算。',
  hdr: '32 位保留线性亮度。8 位和 16 位启用色调映射，参考照片用于对齐及去重影。',
}
export function updateCombine(root, count) {
  const f = (k) => root.querySelector('[name="' + k + '"]')
  const m = f('method').value,
    mix = mergeMix(m),
    aligned = f('align').checked,
    hdr = m === 'hdr',
    blend = mix && f('blend').checked
  const curved = ['spherical', 'cylindrical', 'auto'].includes(f('projection').value)
  const tone = hdr && ['8', '16'].includes(f('depth').value)
  const when = {
    hdr,
    layers: m === 'layers',
    statistics: m === 'statistics',
    smart: f('smart').checked,
    align: aligned,
    center: !aligned,
    mix,
    blend,
    seamless: m !== 'exposure',
    focus: blend && m === 'focus',
    strength: blend && m !== 'panorama',
    curved,
    fov: curved && f('manualFov').checked,
    reference: aligned || blend || hdr,
    deghost: f('deghost').checked,
    power: f('response').value === 'gamma',
    base: f('manualBase').checked,
    tone,
    toneStrength: f('toning').value !== 'exposure',
    toneLocal: f('toning').value === 'local',
  }
  for (const el of root.querySelectorAll('[data-when]')) el.hidden = !when[el.dataset.when]
  for (const input of root.querySelectorAll('.photoSettings input,.photoSettings select,.mixEV input'))
    input.disabled = !!input.closest('[data-when][hidden]')
  f('depth').querySelector('[value=auto]').disabled = hdr
  root.querySelector('[data-hint]').textContent = hints[m]
  root.querySelector('[data-count]').textContent = '· ' + count
  root.querySelector('[data-combine=points]').disabled = count < 2
  if (when.statistics) stackFields(root)
  return m
}
export function combinationOptions(root, controls, curves) {
  const f = (k) => root.querySelector('[name="' + k + '"]'),
    v = (k) => f(k).value,
    n = (k) => +v(k),
    on = (k) => f(k).checked
  const method = v('method'),
    mix = mergeMix(method),
    align = on('align')
  const reference = v('reference') === 'auto' ? undefined : n('reference')
  const o = {
    method,
    smart: on('smart'),
    align,
    profile: v('profile'),
    depth: v('depth') === 'auto' ? undefined : n('depth'),
  }
  if (method === 'layers') o.asObject = on('asObject')
  if (align)
    o.alignment = {
      projection: v('projection'),
      accuracy: v('accuracy'),
      extent: v('extent'),
      reference,
      fov: !f('fov').disabled ? n('fov') : undefined,
      controls: controls.length ? controls : undefined,
    }
  else o.center = on('center')
  if (mix) {
    o.blend = on('blend')
    if (o.blend)
      o.blending = {
        reference,
        seamless: method !== 'exposure' && on('seamless'),
        feather: n('feather'),
        trim: on('trim'),
        radius: method === 'focus' ? n('radius') : undefined,
        strength: method === 'panorama' ? undefined : n('strength'),
      }
    o.fillEdges = on('fillEdges')
  }
  if (method === 'statistics') o.stack = stackFields(root)
  if (method === 'hdr') {
    o.keepSources = on('keepSources')
    const response = v('response')
    if (response === 'curve') check(curves, '请先载入曲线文件')
    o.hdr = {
      response,
      reference,
      exif: on('exif'),
      deghost: on('deghost'),
      base: on('manualBase') ? n('base') : undefined,
    }
    if (response === 'gamma') o.hdr.power = n('power')
    if (response === 'curve') o.hdr.curves = curves
    if (o.hdr.deghost)
      Object.assign(o.hdr, {
        threshold: n('threshold'),
        feather: n('deghostFeather'),
        ghostChannel: on('ghostChannel'),
      })
    if (o.depth < 32) {
      o.hdr.keepRadiance = on('keepRadiance')
      o.tone = {
        toning: v('toning'),
        exposure: n('exposure'),
        gamma: n('gamma'),
        strength: n('toneStrength'),
        radius: n('toneRadius'),
        detail: n('detail'),
      }
    }
  }
  return o
}
