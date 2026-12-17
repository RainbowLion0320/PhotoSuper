import { logo, icon } from './icons.js'
import { check, surface } from '../core/surface.js'
import { returnArchive, reviewRun } from '../core/interop-review.js'
import runScript from '../validation/photoshop/Run.jsx'
import { adler, parseManifest } from '../core/interop.js'
import suite from '../validation/photoshop/suite.tsv'

const expected = parseManifest(suite).entries
const q = (s) => document.querySelector(s)
const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
q('#brand').insertAdjacentHTML('afterbegin', logo)
q('.folder').innerHTML = icon('FolderOpen', 42)
const read = q('#files'),
  notice = q('#notice')
const descriptions = {
  layers: '图层组和剪贴',
  type: '混排与段落文字',
  'path-type': '路径与变形文字',
  vector: '形状与剪切路径',
  masks: '双蒙版和 Alpha 通道',
  pattern: '图案与渐变填充',
  effects: '图层样式',
  adjustments: '调整图层',
  embedded: '共享智能对象与滤镜',
  comps: '图层复合、参考线与切片',
  artboards: '多画板与参考线',
  frames: '帧动画',
  timeline: '视频时间轴',
  profile: '广色域与 16 位渐变',
  gray: '16 位灰度',
  cmyk: 'CMYK 和专色',
  'cmyk-16': '16 位 CMYK 分色',
  lab: '16 位 Lab',
  hdr: '32 位 HDR 与曝光',
  brush: '笔触和蒙版',
  'pdf-text': 'Photoshop PDF · 混排文字',
  'pdf-gray': 'Photoshop PDF · 16 位灰度',
  'pdf-smart': 'Photoshop PDF · 智能对象',
  'pdf-cmyk': 'Photoshop PDF · CMYK 和专色',
  pencil: '手绘曲线 · 通道映射与 PSD 转 PSB',
  'multi-style': '双投影和双描边 · PSB 转 PSD',
  'region-16': '16 位分区编辑 · 嵌入对象和蒙版',
  'region-alpha': '半透明分区编辑 · 互补蒙版和内部图层',
  'placed-pdf': '置入 PDF · 第二页与成品框',
  'camera-original': '相机原稿 · 可重新显影的 PSB',
  metadata: '文件简介 · 多语言 XMP 和 IPTC',
  analysis: '分析 · 注释、计数与颜色取样点',
  'tiff-text': '分层 TIFF · 混排文字',
  'tiff-smart': '分层 TIFF · 嵌入对象与智能滤镜',
  'tiff-cmyk': '分层 TIFF · CMYK、专色和 Alpha',
  'tiff-gray': '分层 TIFF · 16 位灰度',
  'tiff-hdr': '分层 TIFF · 32 位 HDR',
  'print-bitmap': '位图网点与画布旋转',
  'print-indexed': '索引色表与画布旋转',
  'print-duotone': '双色调油墨与画布旋转',
  'print-multichannel': '多通道印版与画布旋转',
  panorama: '全景拼接 · 原片和接缝蒙版',
  'focus-stack': '焦点堆叠 · 两个焦平面',
  'stack-stats': '统计堆栈 · 中间值与最大值',
  'hdr-merge': '合并 HDR · 五档曝光与去重影',
  'exr-parts': '多部分 EXR · 深度、ID 和反射',
  'lookup-grid': '颜色查找 · 三维表与通道次序',
  'lookup-link': '颜色查找 · 设备链接配置文件',
  'hue-ranges': '色相范围与可选颜色',
  'map-stops': '渐变映射 · 颜色与透明度标记',
  'dissolve-field': '溶解 · 不透明度与随机分布',
  'noise-gradient': '8 位杂色渐变 · 参数对照',
  'noise-gradient-16': '16 位杂色渐变 · 参数对照',
  origin: 'Photoshop 原生对照稿',
}
const manualChecks = {
  'panorama.psd':
    '双击三个对象检查嵌入原片。分别开关蒙版与剪贴曲线，检查接缝。返回稿 Center 的蒙版浓度应为 80%。',
  'focus-stack.psd': '分别开关 Front 和 Back，观察两个焦平面的清晰范围。返回稿 Front 的蒙版浓度应为 80%。',
  'stack-stats.psd':
    '双击 Observations，应有七张输入和一层统计结果。返回稿由中间值改为最大值。在 PhotoSuper 中确认仍可切换统计模式。',
  'hdr-merge.psd': '核对五个对象、32 位高光和去重影区域通道。返回稿应出现 ReturnExposure，曝光度为 −1.25。',
  'exr-parts.psd':
    '核对 Beauty、ID、Z、反射图层。返回稿应出现 −1.25 的曝光度调整。回到 PhotoSuper 尝试提取 EXR 原稿。',
  'lookup-grid.psd':
    '打开 LookupTarget 的属性。核对数据顺序为 RGB，表顺序从 BGR 切到 RGB。注意是否要求重新定位 CUBE。',
  'lookup-link.psd': '检查 LookupTarget 的设备链接配置文件是否可用，返回稿应启用仿色。',
  'hue-ranges.psd':
    '选择 HueTarget 的红色范围。返回稿色相为 −16，右侧过渡终点为 57°。SelectiveTarget 的中性色黑版为 +13%。',
  'map-stops.psd':
    '双击渐变条。返回稿应有 5 个色标，新色标位于 50%，颜色为 #55ddce。3 个透明度标记中的第二个应为 80%。',
  'dissolve-field.psd':
    '按 100% 放大率检查黑白颗粒。返回稿 Field 0 的图层不透明度从约 50% 降至 25%。请保留前后两张 PNG。',
  'noise-gradient.psd':
    '逐行检查 15 个杂色渐变是否仍能调整。返回稿第一行的种子与 Noise 6 相同。请保留两轮 PNG。',
  'noise-gradient-16.psd':
    '检查 16 位杂色渐变，首尾条带在第一轮应相同。返回稿第一行应与 Noise 6 同色。保留另存的 PSD 供核对高位深样本。',
  'pencil.psb':
    '双击 PencilTarget。红和蓝通道应为手绘曲线，返回稿的绿色通道在输入 128 处应为 143。试着改动一点再撤销。',
  'multi-style.psd':
    '打开 StyleTarget 的图层样式。核对两项投影、两项描边能单独编辑。返回稿交换了投影顺序，并将第二项描边改为 8 像素。',
  'region-16.psb':
    '检查 SmartTarget 和蒙版是否一起移动了 3 像素。双击对象，内部仍应有 16 位的 PatchTarget 和 Highlight 两层及背景。',
  'region-alpha.psd':
    '检查原稿组和 MaskedInset 的互补蒙版边缘。双击打开对象，返回稿内部应增加一层 PatchReturn。',
}
const features = {
  unfinished: '中断项',
  channels: '原始通道',
  samplers: '颜色取样点',
  counts: '计数',
  metadata: '文件简介',
  frames: '动画帧',
  filters: '智能滤镜',
  descriptors: '扩展描述',
  slices: '切片',
  timeline: '视频时间轴',
  paths: '路径',
  png: 'PNG 预览',
}
const stepNames = {
  interrupted: '测试',
  copy: '复制',
  open: '打开',
  text: '编辑文字',
  smart: '移动智能对象',
  type: '编辑文字',
  rotate: '旋转画布',
  comp: '应用复合',
  edit: '修改',
  save: '另存',
  reopen: '重开',
  persist: '改动保留',
  resume: '再次编辑',
  done: '完成',
}
const title = (row) => descriptions[row.file.split('.')[0]] || '合成测试稿'
let info,
  edits,
  scope = 'all',
  search = '',
  details = new Set()
let pictures = new Map()
let paired, bundle
const saved = q('#saved-review')
const requiresReview = (r) =>
  !!(
    r.rounding16 ||
    r.unchecked.length ||
    !r.metrics ||
    r.visualError ||
    r.error ||
    r.returnError ||
    !r.resumed ||
    r.metrics?.changed ||
    r.issues.length
  )
const manual = (r) => requiresReview(r) || !!r.note?.trim()
const filters = {
  all: () => true,
  failed: (r) => !r.resumed,
  structure: (r) => r.issues.length > 0,
  rounding: (r) => !!r.rounding16,
  pixels: (r) => r.metrics?.changed > 0,
  above: (r) => r.metrics?.affected > 0,
  manual,
}
function show(message, bad = false) {
  notice.className = bad ? 'warn' : ''
  notice.hidden = !message
  notice.textContent = message
}
function send(name, data, type) {
  const url = URL.createObjectURL(new Blob([data], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
async function decode(bytes, width, height) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  check(
    bytes.length > 24 &&
      v.getUint32(0) === 0x89504e47 &&
      v.getUint32(16) === width &&
      v.getUint32(20) === height,
    '预览尺寸或格式不匹配',
  )
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }))
  try {
    const src = new Image()
    src.src = url
    await src.decode()
    const canvas = surface(width, height)
    canvas.getContext('2d').drawImage(src, 0, 0)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}
function stat(label, n, total, accent = '') {
  return `<section><span>${label}</span><strong class="${accent}">${n} <small>/ ${total}</small></strong></section>`
}
function detail(r) {
  const m = r.metrics,
    imgs = pictures.get(r.file)
  const lines = [
    r.psError,
    r.error,
    r.returnError && '无法准备返回稿 · ' + r.returnError,
    r.visualError,
    ...r.issues.map((issue) => {
      if (issue === 'ICC profile' && r.icc)
        return '嵌入的 ICC 配置已变化，' + r.icc.before + ' → ' + r.icc.after + ' 字节'
      if (issue === 'colorModeData') return '色彩模式记录有变化，需另查色表或油墨预览值'
      return issue
    }),
  ].filter(Boolean)
  const unchecked = [...new Set(r.unchecked.map((x) => x.split('.').at(-1)).map((x) => features[x] || x))]
  const badges = Object.entries(r.steps)
    .map(([k, v]) => `<span class="${v ? 'ok' : 'warn'}">${v ? '✓' : '—'} ${stepNames[k]}</span>`)
    .join('')
  return `<section class="detail"><div class="phases">${badges}</div>
 ${manualChecks[r.file] ? '<p>' + esc(manualChecks[r.file]) + '</p>' : ''}
 ${r.checks?.length ? '<p>内容一致　' + r.checks.map(esc).join('、') + '</p>' : ''}
 ${r.channels?.remappedMasks ? '<p>' + r.channels.remappedMasks + ' 个蒙版的裁切范围或通道编号发生变化，已按原坐标和背景色逐样本比较。</p>' : ''}
 ${r.channels?.verified ? '<p>逐样本核对 ' + r.channels.verified + ' 个通道，共 ' + r.channels.samples.toLocaleString() + ' 个样本。' + (r.channels.affected ? r.channels.affected.toLocaleString() + ' 个样本有变化。' : '已比较的通道样本值相同。') + '</p>' : ''}
 ${r.rounding16 ? '<p class="warn">16 位精度变化　' + r.rounding16.planes + ' 个通道的 ' + r.rounding16.samples.toLocaleString() + ' 个样本发生取整，最大差 ' + r.rounding16.peak + ' / 65535。整条通道与 Photoshop 工作色阶转换结果相符。请保留原精度文件，需要往返时可另存兼容副本。</p><p>' + r.rounding16.details.map(({label,changed}) => esc(label) + '　' + changed.toLocaleString()).join(' · ') + '</p>' : ''}
 ${lines.map((s) => '<p class="warn">' + esc(s) + '</p>').join('')}
 <label class="note">手动检查记录<textarea data-note="${esc(r.file)}" rows="2" maxlength="2000" placeholder="在这里记录字体替换、修复提示、颜色或其他差异。保存检查结果时会一并导出。">${esc(r.note)}</textarea></label>
 ${unchecked.length ? '<p>另查　' + esc(unchecked.join('、')) + '</p>' : ''}
 ${
   m && imgs
     ? `<div class="gallery">${imgs.map((src, i) => `<figure><img src="${src}" alt=""><figcaption>${['输入文件合成图', 'Photoshop 预览', '差异 ×4'][i]}</figcaption></figure>`).join('')}</div>
 <p>${m.changed.toLocaleString()} 个像素有差异　·　平均绝对误差 ${m.mae.toFixed(3)}　·　透明度最大差 ${m.alphaMax}　·　99% 像素差不超过 ${m.p99}</p>`
     : r.rotatedChannels
       ? `<p>按 90° 旋转前后的坐标检查了 ${r.rotatedChannels} 个原始通道。发现的差异列在上方，显示与印刷颜色需另行核对。</p>`
       : '<p>无可用像素对照。请在 Photoshop 内复核显示、通道和颜色。</p>'
 }</section>`
}
function render() {
  const outbound = info.phase === 'outbound'
  q('#rows').innerHTML =
    info.rows
      .map((r, i) => {
        if (!filters[scope](r) || !(r.file + ' ' + title(r)).toLowerCase().includes(search)) return ''
        const expanded = details.has(r.file)
        const max = r.metrics?.max
        const state = !r.resumed ? (stepNames[r.stage] || '检查') + '未完成' : '已完成'
        const check = r.issues.length ? r.issues.length + ' 项' : r.rounding16 ? '16 位取整' : r.reopened ? '已测项一致' : '未验证'
        const final = outbound ? (r.prepared ? '已生成' : '未生成') : r.reopened ? '已读回' : '未读回'
        return `<button class="grid testcase" data-row="${i}" aria-expanded="${expanded}"><span><b>${title(r)}</b><small>${esc(r.file)}</small></span>
   <span class="${r.resumed ? 'ok' : 'warn'}">${state}</span><span class="${r.issues.length || r.rounding16 ? 'warn' : ''}">${check}</span>
   <span class="${max > 2 ? 'warn' : ''}">${max ?? '未测'}</span><span>${r.metrics ? r.metrics.affected.toLocaleString() + ' px' : '—'}</span>
   <span>${final}</span>${icon('ChevronRight', 14)}</button>${expanded ? detail(r) : ''}`
      })
      .join('') || '<div class="empty">没有匹配的测试稿</div>'
  for (const b of document.querySelectorAll('[data-scope]'))
    b.setAttribute('aria-pressed', String(b.dataset.scope === scope))
}
function summary() {
  const outbound = info.phase === 'outbound'
  q('#welcome').hidden = true
  q('#report').hidden = false
  q('#phase').textContent = outbound ? '01　PhotoSuper → Photoshop' : '02　Photoshop → PhotoSuper → Photoshop'
  q('#headline').textContent = outbound ? '首次交接结果' : '返回稿检查结果'
  q('#host').textContent =
    'Photoshop ' + info.photoshop + '　/　' + info.system + '　·　' + info.total + ' 份测试文件'
  q('#stats').innerHTML =
    stat(
      '完成编辑、重开和再次编辑',
      info.editable,
      info.total,
      info.editable === info.total ? 'ok' : 'warn',
    ) +
    stat('发现结构差异的文档', info.structural, info.total, info.structural ? 'warn' : '') +
    stat('像素有差异 / 已测文档', info.changed, info.measured, info.changed ? 'warn' : '') +
    stat('需人工复核的文档', info.unresolved, info.total)
  q('#output-col').textContent = outbound ? '返回稿' : '再次读回'
  const lines = []
  const affected = info.rows.filter(filters.above).length
  if (info.measured) lines.push('有 ' + affected + ' 份预览的最大差值超过 2 个色阶。')
  if (info.rounding16) lines.push(info.rounding16 + ' 份稿件有 16 位取整差异，已列入人工复核。')
  let flag = false
  if (info.interrupted) {
    lines.push('本次运行中断，仅读取了已写入的逐份记录。请重新运行未完成的测试。')
    flag = true
  }
  if (info.photoshop === 'SIMULATION ONLY') {
    lines.push('模拟宿主，仅用于测试验收工具。')
    flag = true
  }
  if (outbound) {
    const missing = expected.filter((e) => !info.rows.some((r) => r.file === e.file && r.adler === e.adler))
    if (missing.length) {
      lines.push('缺少 ' + missing.length + ' 个校验值匹配的标准样本。')
      flag = true
    }
    if (info.stacks) {
      const s = info.stacks
      lines.push(
        '堆栈对照已测 ' +
          s.samples +
          ' / 11 种，单点 RGB 差值不超过 1 的有 ' +
          s.withinOne +
          ' 种。详情已写入检查结果。',
      )
      if (s.samples !== 11 || s.withinOne !== 11) flag = true
    }
    const origin = info.origin
    if (origin.prepared) lines.push('已读取 Photoshop 新建的原生对照稿。')
    else {
      lines.push('原生对照稿需检查。' + (origin.error || origin.returnError || ''))
      flag = true
    }
    if (origin.measurement?.present && origin.measurement.hostConfirmed)
      lines.push('原生比例尺已核对，25 px 对应 10 mm。')
    else if (origin.prepared) lines.push('原生比例尺尚未确认，请核对原生对照稿。')
    if (bundle) {
      if (info.prepared) lines.push('已重新编辑并生成 ' + info.prepared + ' 份返回稿。')
    } else if (edits.length)
      lines.push(
        '返回包包含 ' +
          edits.length +
          ' 个重新编辑的文档。请解压并运行其中的 Run.jsx，再用本页读取第二轮结果。',
      )
    else lines.push('没有可重新编辑的稿件，请检查每行的失败步骤。')
  } else if (!bundle) {
    lines.push('两轮结果请分别保存。核对字体、样式、智能滤镜、时间轴和印刷效果，并记录 Photoshop 的警告。')
  }
  if (bundle) lines.push('实测步骤以各行记录为准。请单独核对字体、颜色、随机效果和打印输出。')
  if (info.rows.some((r) => r.error || r.returnError || r.psError)) flag = true
  q('#next').textContent = lines.join(' ')
  q('#next').className = flag ? 'warn' : ''
  q('#return').hidden = !edits.length
  q('input[type=search]').value = search = ''
  scope = 'all'
  details = new Set()
  render()
}
async function process(files) {
  const paths = files.map((f) => [f.webkitRelativePath || f.name, f])
  const reports = paths.filter(([path]) => /(^|\/)report\.json$/.test(path))
  const sessions = paths.filter(([path]) => /(^|\/)checks\/session\.json$/.test(path))
  check(
    reports.length <= 1 && sessions.length <= 1 && (sessions.length || reports.length),
    '请选择单次测试的 run-… 文件夹，其中应包含 report.json 或 checks 记录。',
  )
  const main = reports[0]?.[0].slice(0, -'report.json'.length)
  const checkpoint = sessions[0]?.[0].slice(0, -'checks/session.json'.length)
  check(main === undefined || checkpoint === undefined || main === checkpoint, '请单独选择一个 run-… 文件夹')
  const base = main ?? checkpoint
  const index = new Map(
    paths.filter(([path]) => path.startsWith(base)).map(([p, f]) => [p.slice(base.length), f]),
  )
  async function load(path, max = 64 * 1024 * 1024) {
    const file = index.get(path)
    check(file && file.size <= max && file.size > 0, '缺少文件或超出测试范围 · ' + path)
    return new Uint8Array(await file.arrayBuffer())
  }
  // Keep the first pass only for the immediately following, matching run.
  // Neither filenames alone nor a prior folder selection establish a pair.
  const previous = info?.phase === 'outbound' && edits.length
    ? { info, pictures, stamps: new Map(edits.map(({ name, bytes }) => [name, adler(bytes)])) }
    : null
  const imagesByFile = new Map()
  const result = await reviewRun({
    load,
    decode,
    interrupted: !reports.length,
    progress: async (file, i, n) => {
      show('正在比对 ' + (i + 1) + ' / ' + n + '　' + file)
      await new Promise((resolve) => setTimeout(resolve, 5))
    },
    visual: (row, ...images) => {
      imagesByFile.set(
        row.file,
        images.map((c) => c.toDataURL('image/png')),
      )
    },
  })
  info = result.info
  edits = result.edits
  pictures = imagesByFile
  paired = previous && info.phase === 'return' && !info.interrupted &&
    previous.stamps.size === info.rows.length && info.rows.every((r) => previous.stamps.get(r.file) === r.adler)
    ? previous : null
  q('#illustrated').textContent = paired ? '导出双向图文报告' : '导出图文报告'
  summary()
  show('')
}
for (const b of [q('#choose'), q('#again')]) b.onclick = () => read.click()
read.onchange = async () => {
  const files = Array.from(read.files)
  if (!files.length) return
  read.value = ''
  q('#again').disabled = q('#choose').disabled = true
  q('#welcome').hidden = true
  q('#report').hidden = true
  try {
    await process(files)
  } catch (e) {
    q('#welcome').hidden = false
    show(e.message || '无法读取此目录', true)
  } finally {
    q('#again').disabled = q('#choose').disabled = false
  }
}
q('#return').onclick = () => {
  try {
    send('PhotoSuper-Return.zip', returnArchive(runScript, edits), 'application/zip')
  } catch (e) {
    show(e.message, true)
  }
}
q('#save-report').onclick = () =>
  send('PhotoSuper-' + info.phase + '.json', JSON.stringify(info, null, 2), 'application/json')
q('#illustrated').onclick = () => {
  // Store only the existing report and rendered PNGs. No source documents,
  // native file handles or executable code from the supplied folder.
  const item = (data, images) => ({ info: data, images: [...images] })
  const parts = paired ? [item(paired.info, paired.pictures)] : []
  parts.push(item(info, pictures))
  const page = document.documentElement.cloneNode(true)
  for (const id of ['rows', 'stats', 'notice', 'next', 'phase', 'headline', 'host', 'saved-review'])
    page.querySelector('#' + id).replaceChildren()
  page.querySelector('#brand').textContent = 'PhotoSuper'
  page.querySelector('#report').hidden = true
  page.querySelector('#saved-review').textContent = JSON.stringify(parts).replaceAll('<', '\\u003c')
  const label = paired ? 'Verification' : info.phase
  send('PhotoSuper-' + label + '.html', '<!doctype html>\n' + page.outerHTML, 'text/html;charset=utf-8')
}
q('#rows').oninput = (e) => {
  if (!e.target.matches('[data-note]')) return
  const r = info.rows.find((r) => r.file === e.target.dataset.note)
  r.note = e.target.value
  info.unresolved = info.rows.filter(manual).length
  q('#stats section:last-child').outerHTML = stat('需人工复核的文档', info.unresolved, info.total)
}
q('#rows').onclick = (e) => {
  const b = e.target.closest('[data-row]')
  if (!b) return
  const name = info.rows[+b.dataset.row].file
  if (details.has(name)) details.delete(name)
  else details.add(name)
  render()
  q('[data-row="' + b.dataset.row + '"]').focus({ preventScroll: true })
}
q('input[type=search]').oninput = (e) => {
  search = e.target.value.trim().toLowerCase()
  render()
}
for (const b of document.querySelectorAll('[data-scope]'))
  b.onclick = () => {
    scope = b.dataset.scope
    render()
  }

if (saved.textContent) {
  bundle = JSON.parse(saved.textContent)
  saved.remove()
  q('#illustrated').hidden = true
  q('#again').hidden = bundle.length !== 2
  q('#again').className = 'primary'
  read.disabled = true
  function activate(index) {
    info = bundle[index].info
    pictures = new Map(bundle[index].images)
    edits = []
    q('#again').textContent = index === 0 ? '查看返回稿 →' : '← 查看首次交接'
    q('#again').onclick = () => activate(1 - index)
    summary()
  }
  activate(0)
}
