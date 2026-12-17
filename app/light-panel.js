import { choose, options, field, escape, showDialog, onDialogClose, toast } from './ui.js'
import { lightInfo } from '../core/light-open.js'
import { updateViews } from '../core/exr-update.js'
import { lightPixels } from '../core/exr-export.js'
import { sceneSpaces } from '../core/scene-color.js'
import { exrMethods } from '../core/exr-index.js'
import { renderPrecise } from '../core/compositor.js'
import { profileOf } from '../core/color-profile.js'
import { check } from '../core/surface.js'
import { readLightCopy, writeLightCopy } from './background-save.js'
import { viewControls, viewSetup } from './light-view.js'

export const lightPath = (path) => /\.(exr|hdr|pic|pfm)$/i.test(path)
const toggle = (name, label, checked = false) =>
  `<label class="lightCheck"><input name="${name}" type="checkbox" ${checked ? 'checked' : ''}>${label}</label>`
const obj = (rows, fn) => Object.fromEntries(rows.map(fn))
function exrControls(info) {
  const partLabels = obj(info.parts, (p, i) => ['p' + i, i + 1 + ' · ' + (p.name || '图像')])
  return `${choose('图像部分', 'part', { '*': '全部部分', ...partLabels }, '*')}
 ${choose('通道组', 'prefix', { '*': '全部通道组' }, '*')}
 ${choose('分辨率', 'level', {}, '')}
 ${choose('画布', 'window', { display: '显示窗口', data: '数据窗口', union: '显示与数据的并集' }, 'display')}
 ${choose('Alpha', 'alpha', { premultiplied: '预乘 → 透明度', straight: '直通 → 透明度', channel: '预乘 → 独立通道' }, 'premultiplied')}
 ${toggle('aux', '深度及其他数据作为灰度层', true)}
 <div data-channel-info></div>`
}
function readFields(info) {
  return `<section class="photoSettings">
 <b>${info.format === 'EXR' ? 'OpenEXR' : info.coding?.endsWith('xyze') ? 'Radiance XYZE' : info.format === 'HDR' ? 'Radiance RGBE' : 'Portable Float Map'}</b>
 ${info.parts ? exrControls(info) : `<span>${info.width} × ${info.height} px</span>`}
 ${info.format === 'PFM' ? toggle('scale', '按比例归一化 · ' + info.scale, true) : toggle('numbers', '仅保留原始数值，不转换色度')}
 ${info.format === 'HDR' ? toggle('exposure', '还原曝光与颜色增益 · ×' + info.exposure.toPrecision(4)) : ''}
 ${toggle('embed', '在 PSD / PSB 中嵌入原件')}
 <div data-disclosure class="note">原件可能含隐藏图像、设备和位置等元数据。需要原样提取或选择性回写时再嵌入。</div>
 <p data-summary role="status"></p><div class="note" data-issues></div>
 </section>`
}
export async function openLightFile(file, onOpen, label = '打开文档') {
  const bytes = new Uint8Array(await file.arrayBuffer()),
    info = lightInfo(bytes)
  const body = `<div class="photoPanel lightPanel">${viewControls()}${readFields(info)}</div>`
  let doc, view, complete, root
  const closed = new Promise((resolve) => {
    complete = resolve
  })
  showDialog(
    '导入浮点图像 · ' + escape(file.name),
    body,
    label,
    async () => {
      check(doc, '请等待图像载入')
      const v = view.settings()
      const display = v.exposure || v.gamma !== 1 || v.clipping || v.mode !== 'color' ? v : undefined
      root.querySelector('.primary').disabled = true
      try {
        return await onOpen(doc, display)
      } finally {
        root.querySelector('.primary').disabled = false
      }
    },
    (form) => {
      root = form
      const q = (s) => form.querySelector(s),
        f = form.elements
      view = viewSetup(form)
      const status = q('[data-summary]'),
        issues = q('[data-issues]'),
        submit = q('.primary')
      let job, timer
      function partOptions() {
        const all = f.part.value === '*',
          part = info.parts[all ? 0 : +f.part.value.slice(1)]
        const levels = part.levels.filter(
          (l) => !all || info.parts.every((p) => p.levels.some((row) => row[0] === l[0] && row[1] === l[1])),
        )
        f.level.innerHTML = options(
          obj(levels, ([x, y, w, h]) => [
            x + ',' + y,
            (x || y ? 'L' + x + '×' + y + ' · ' : '全尺寸 · ') + w + ' × ' + h,
          ]),
          '0,0',
        )
        f.level.closest('label').hidden = levels.length === 1
        const groups = obj(part.groups, (g, i) => [
          'g' + i,
          (g.prefix || '主视图') + ' · ' + g.kind.toUpperCase() + (g.alpha ? 'A' : ''),
        ])
        f.prefix.innerHTML = options({ '*': '全部通道组', ...groups }, '*')
        f.prefix.closest('label').hidden = (all && info.parts.length > 1) || part.groups.length === 1
        f.part.closest('label').hidden = info.parts.length === 1
        const names = part.channels.map((c) => c.name + ' ' + c.type.toUpperCase())
        q('[data-channel-info]').textContent =
          all && info.parts.length > 1
            ? info.parts.length +
              ' 个部分 · ' +
              info.parts.reduce((n, p) => n + p.channels.length, 0) +
              ' 个通道'
            : part.compression.toUpperCase() + ' · ' + names.join(' / ')
      }
      function settings() {
        const out = { embed: f.embed.checked }
        if (info.parts) {
          if (f.part.value !== '*') out.part = +f.part.value.slice(1)
          if (f.prefix.value !== '*')
            out.prefix = info.parts[out.part ?? 0].groups[+f.prefix.value.slice(1)].prefix
          out.level = f.level.value.split(',').map(Number)
          out.window = f.window.value
          out.alpha = f.alpha.value
          out.aux = f.aux.checked ? 'layers' : 'skip'
        }
        if (f.numbers) out.space = f.numbers.checked ? 'numbers' : 'convert'
        if (f.exposure) out.exposure = f.exposure.checked
        if (f.scale) out.scale = f.scale.checked
        return out
      }
      function change(e) {
        if (info.parts) {
          if (!e || e.target === f.part) partOptions()
          f.window.disabled = f.level.value !== '0,0'
          f.aux.disabled = f.prefix.value !== '*'
          if (f.aux.disabled) f.aux.checked = true
        }
        if (doc && e?.target === f.embed) {
          doc.lightSource.settings.embed = f.embed.checked
          return
        }
        job?.abort()
        clearTimeout(timer)
        const current = (job = new AbortController())
        submit.disabled = true
        doc = undefined
        view.load()
        status.textContent = '正在读取 32 位图像…'
        issues.textContent = ''
        timer = setTimeout(
          async () => {
            try {
              const next = await readLightCopy(bytes, current.signal, settings())
              if (current.signal.aborted) return
              const detail = view.load(next, renderPrecise(next))
              status.textContent =
                next.width + ' × ' + next.height + ' px · ' + next.layers.length + ' 个图层\n' + detail
              issues.textContent = next.compatibility.warnings.join('\n')
              doc = next
              submit.disabled = false
            } catch (error) {
              if (!current.signal.aborted) status.textContent = error.message
            }
          },
          e ? 95 : 0,
        )
      }
      q('.photoSettings').onchange = change
      onDialogClose(form, () => {
        job?.abort()
        clearTimeout(timer)
        complete()
      })
      change()
    },
  )
  return closed
}
const compressionNames = obj(exrMethods.slice(0, 10), (m, i) => [
  m,
  m === 'none' ? '无压缩' : m.toUpperCase() + (i > 4 ? ' · 可有损' : ''),
])
function outputFields(doc, targets) {
  const src = doc.lightSource
  const choices = { export: '导出当前画面' }
  if (targets.length) choices.update = '选择性回写原视图'
  if (src) choices.original = '提取未修改的原件'
  return `<section class="photoSettings">
 ${choose('保存方式', 'saveMode', choices, 'export')}
 ${choose('文件格式', 'format', { exr: 'OpenEXR', hdr: 'Radiance HDR', pfm: 'PFM' }, src?.format || 'exr')}
 <div data-section="update">
 ${choose(
   '回写到',
   'destination',
   obj(targets, (t, i) => ['t' + i, t.label]),
   't0',
 )}
 ${choose('独立 Alpha', 'plate', { auto: '匹配原通道', original: '保留原透明度', ...obj(doc.plates || [], (p, i) => ['p' + i, p.name]) }, 'auto')}
 ${toggle('levelOnly', '仅更新所选层级，保留其他层级')}
 </div>
 <div data-section="exr">
 ${choose('位深', 'precision', { float: '32 位浮点', half: '16 位半精度' }, 'float')}
 ${choose('压缩', 'compression', compressionNames, 'zip')}
 ${field('量化级别', 'quality', 45, 'number', 'min="0" max="1000" step="1"')}
 ${choose('颜色空间', 'space', sceneSpaces, 'srgb')}
 ${choose('存储', 'tileSize', { scan: '扫描行', t32: '32 × 32 图块', t64: '64 × 64 图块', t128: '128 × 128 图块', t256: '256 × 256 图块' }, 'scan')}
 ${choose('透明度', 'alpha', { premultiplied: '预乘 Alpha', straight: '直通 Alpha', omit: '忽略' }, 'premultiplied')}
 ${choose('布局', 'layout', { composite: '合成画面', layers: '顶层图层 → 命名通道组', multipart: '顶层图层 → 多部分' }, 'composite')}
 ${toggle('composite', '同时包含合成画面', true)}
 ${doc.plates?.length ? toggle('channels', '包含 Alpha 与专色色版数值') : ''}
 </div>
 <div data-section="hdr">${toggle('xyze', 'CIE XYZE 编码')}</div>
 <div data-section="pfm">
 ${choose('字节序', 'endian', { little: '小端', big: '大端' }, 'little')}
 ${toggle('gray', '仅导出灰度亮度')}
 </div>
 <div data-warning class="note"></div>
 <button type="button" data-trial>预检输出</button>
 <p data-summary role="status"></p></section>`
}
function summary({ bytes, report: r, info }) {
  const lines = [info.format + ' · ' + (bytes.length / 1048576).toFixed(2) + ' MiB']
  if (info.parts)
    lines.push(
      info.parts.length + ' 个部分 · ' + info.parts.reduce((n, p) => n + p.channels.length, 0) + ' 个通道',
    )
  if (r.changedBlocks != null)
    lines.push(
      '更新 ' +
        r.pixels.toLocaleString() +
        ' px · 重写 ' +
        r.changedBlocks +
        ' 块 · 复用 ' +
        r.originalBlocks +
        ' 块',
    )
  if (r.negative) lines.push(r.negative + ' 个像素的负值归零')
  if (r.underflow) lines.push(r.underflow + ' 个像素亮度过低')
  if (r.lostAlpha) lines.push(r.lostAlpha + ' 个像素不保留透明度')
  return lines.join('\n')
}
export function lightExport(tab, download, validate) {
  const doc = tab.doc
  let output, controller, result, view, root
  const targets = updateViews(doc)
  const body = `<div class="photoPanel lightPanel">${viewControls(tab.lightView)}${outputFields(doc, targets)}</div>`
  showDialog(
    '存储浮点图像副本',
    body,
    '存储副本',
    async () => {
      validate(tab)
      check(tab.doc === doc, '文档已更新，请重新导出')
      const prepared = await output()
      if (!prepared) return false
      const name =
        tab.name.replace(/\.[^.]+$/, '') +
        ' - ' +
        { export: '副本', update: '回写', original: '原件' }[prepared.mode] +
        '.' +
        prepared.format
      root.querySelector('.primary').disabled = true
      try {
        if (!(await download(name, prepared.bytes, 'application/octet-stream'))) return false
        toast('已导出 ' + name)
      } finally {
        root.querySelector('.primary').disabled = false
      }
    },
    (form) => {
      root = form
      const q = (s) => form.querySelector(s),
        f = form.elements,
        trial = q('[data-trial]'),
        submit = q('.primary'),
        status = q('[data-summary]')
      view = viewSetup(form)
      const info = view.load({ profile: profileOf('srgb'), mode: 'RGB' }, lightPixels(doc))
      function change() {
        result = undefined
        controller?.abort()
        status.textContent = info
        submit.disabled = trial.disabled = false
        const mode = f.saveMode.value
        if (mode !== 'export') f.format.value = doc.lightSource.format
        f.format.disabled = mode !== 'export'
        const format = f.format.value
        for (const section of form.querySelectorAll('[data-section]'))
          section.hidden = section.dataset.section !== (mode === 'export' ? format : mode)
        const target = targets[+f.destination.value.slice(1)]
        f.plate.closest('label').hidden = !target?.alpha
        f.levelOnly.closest('label').hidden = !target?.multi
        f.quality.closest('label').hidden = !f.compression.value.startsWith('dwa')
        f.quality.disabled = mode !== 'export' || format !== 'exr' || f.quality.closest('label').hidden
        f.composite.closest('label').hidden = f.layout.value === 'composite'
        const notes = []
        if (mode === 'original') notes.push('提取原始文件，包含原始元数据，不写入当前编辑。')
        else if (mode === 'update')
          notes.push('将当前可见画面写到所选通道组。其他视图、辅助数据和元数据原样保留。')
        else if (format === 'exr') {
          if (f.layout.value !== 'composite')
            notes.push('每个顶层图层独立渲染，包括隐藏内容。组内图层合成，剪贴关系与调整参数留在 PSD 中。')
          if (f.alpha.value === 'straight') notes.push('部分读取器默认使用预乘 Alpha。')
          if (f.alpha.value === 'omit') notes.push('忽略透明度。')
          if (exrMethods.indexOf(f.compression.value) > 4) notes.push('有损压缩可能改变样本值。')
        } else
          notes.push(
            '仅导出合成画面，不含 Alpha。' +
              (format === 'hdr' ? 'RGBE 与 XYZE 使用共享指数，负值归零。' : ''),
          )
        q('[data-warning]').textContent = notes.join(' ')
      }
      function settings() {
        const mode = f.saveMode.value,
          format = f.format.value
        const o = { format, mode }
        if (mode === 'update') {
          const t = targets[+f.destination.value.slice(1)]
          o.part = t.part
          o.prefix = t.prefix
          if (t.multi) o.levelOnly = f.levelOnly.checked
          if (t.alpha && f.plate.value !== 'auto')
            o.plate = f.plate.value === 'original' ? 'original' : +f.plate.value.slice(1)
        }
        if (mode !== 'export') return o
        if (format === 'exr') {
          for (const key of ['precision', 'compression', 'layout', 'space', 'alpha']) o[key] = f[key].value
          if (!f.quality.disabled) o.quality = +f.quality.value
          if (f.tileSize.value !== 'scan') o.tileSize = +f.tileSize.value.slice(1)
          if (o.layout !== 'composite') o.composite = f.composite.checked
          o.channels = !!f.channels?.checked
        } else if (format === 'hdr') o.xyze = f.xyze.checked
        else {
          o.endian = f.endian.value
          o.gray = f.gray.checked
        }
        return o
      }
      output = async () => {
        if (result) return result
        const current = (controller = new AbortController())
        const opts = settings()
        status.textContent = '正在编码与检查…'
        submit.disabled = trial.disabled = true
        try {
          const encoded = await writeLightCopy(doc, current.signal, opts)
          if (current.signal.aborted) return
          result = { ...encoded, ...opts }
          status.textContent = summary(encoded)
          return result
        } catch (e) {
          if (!current.signal.aborted) status.textContent = e.message
        } finally {
          if (!current.signal.aborted) submit.disabled = trial.disabled = false
        }
      }
      q('.photoSettings').oninput = change
      trial.onclick = () => {
        if (form.reportValidity()) output()
      }
      change()
      onDialogClose(form, () => controller?.abort())
    },
  )
}
