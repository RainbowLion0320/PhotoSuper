import { $, choose, escape, field, showDialog, options, toast } from './ui.js'
import { analysisReport, reportBytes } from '../core/analysis-export.js'
import { rulerData, defaultScale, scaleFactor } from '../core/measurements.js'
import { check } from '../core/surface.js'
import { decimal } from './analysis-overlay.js'

const kinds = { ruler: '标尺', selection: '选区', count: '计数', sampler: '颜色取样' }
const input = (label, key, v, min, max, dec = false) =>
  field(label, key, v, 'number', `min="${min}" max="${max}" step="${dec ? 'any' : 1}"`)
const toggle = (name, label, on = false) =>
  `<label class="analysisCheck"><input name="${name}" type="checkbox" ${on ? 'checked' : ''}> ${label}</label>`
export const diameters = Object.fromEntries(
  [1, 3, 5, 11, 31, 51, 101].map((n) => [n, n === 1 ? '取样点' : n + ' × ' + n + ' 平均']),
)
const summaries = {
  count: '标记总数',
  area: '面积',
  pixels: '像素',
  length: '长度',
  width: '宽度',
  height: '高度',
  angle: '角度 °',
  x: 'X',
  y: 'Y',
  endX: '终点 X',
  endY: '终点 Y',
  thirdX: '第三点 X',
  thirdY: '第三点 Y',
  secondLength: '第二段长度',
  includedAngle: '夹角 °',
  perimeter: '周长',
  coverage: '覆盖像素',
  circularity: '圆度',
  centroidX: '质心 X',
  centroidY: '质心 Y',
  markerX: '标记 X',
  markerY: '标记 Y',
  grayMin: '最低灰度',
  grayMax: '最高灰度',
  grayMean: '平均灰度',
  grayMedian: '灰度中值',
  grayStdDev: '灰度标准差',
  integratedDensity: '积分密度',
  index: '编号',
  name: '组名',
  visible: '可见',
  color: '颜色',
  diameter: '取样范围',
  hex: '十六进制',
  rgb: 'sRGB',
  hsb: 'HSB',
  lab: 'Lab',
  cmyk: 'CMYK',
  ink: '油墨总量 %',
  nativeRgb: '合成 RGB',
  opacity: '不透明度 %',
  histogram: '直方图',
  outside: '画布外',
  summary: '合计',
}
function defaultKind(tool, d) {
  const k = { rulerTool: 'ruler', pipette: 'sampler', sampler: 'sampler', count: 'count' }[tool]
  if (
    (k === 'ruler' && d.rulerPoints) ||
    (k === 'sampler' && d.samplers?.length) ||
    (k === 'count' && d.countGroups?.length)
  )
    return k
  return d.selection
    ? 'selection'
    : d.rulerPoints
      ? 'ruler'
      : d.samplers?.length
        ? 'sampler'
        : d.countGroups?.length
          ? 'count'
          : 'selection'
}
const featureInputs = () => `<div class="analysisSub" data-kind="selection">
 ${input('覆盖阈值', 'threshold', 128, 1, 255)}
 ${choose('相邻方式', 'connectivity', { 4: '4 邻域 · 共享边', 8: '8 邻域 · 边或角' }, '8')}
 ${input('最少像素', 'minPixels', 1, 1, 40000000)}
 ${input('最多像素', 'maxPixels', 40000000, 1, 40000000)}
 <span class="note">按选区的覆盖率分开各个物体。提高最少像素可以忽略小杂点。</span></div>`
const featureValues = (v) => ({
  threshold: +v.threshold,
  minPixels: +v.minPixels,
  maxPixels: +v.maxPixels,
  connectivity: +v.connectivity,
})
const modePicker = (form) => {
  const el = form.elements.kind
  const refresh = () =>
    form.querySelectorAll('[data-kind]').forEach((node) => {
      node.hidden = node.dataset.kind !== el.value
      node.querySelectorAll('input,select').forEach((i) => (i.disabled = node.hidden))
    })
  el.onchange = refresh
  refresh()
}
const presetsKey = 'photosuper.scalePresets.1'
function presets() {
  try {
    const data = JSON.parse(localStorage.getItem(presetsKey) || '[]')
    if (Array.isArray(data))
      return data
        .filter(
          (o) =>
            o &&
            typeof o.name === 'string' &&
            typeof o.units === 'string' &&
            Number.isFinite(o.length) &&
            Number.isFinite(o.pixels),
        )
        .slice(0, 100)
  } catch {}
  return []
}
function savePresets(list) {
  try {
    localStorage.setItem(presetsKey, JSON.stringify(list))
  } catch {
    toast('无法在此设备上存储比例预设', true)
  }
}
export function analysisDialogs(h, s, action) {
  const { tab, tool, download, apply, show, edit } = h
  const d = tab().doc
  const scale = d.measureScale || defaultScale
  const groups = d.countGroups || [],
    g = groups[s.group]
  const chosen = defaultKind(tool(), d)
  const n = d.measureLog?.length || 0
  if (action === 'group' || action === 'newGroup') {
    const old = action === 'group' ? g : null
    const colors = ['#42ebd2', '#ffbf76', '#a5b7ff', '#ffa3bf']
    const label = old ? '计数组属性' : '新建计数组'
    showDialog(
      label,
      field(
        '名称',
        'name',
        old?.name || '计数组 ' + (groups.length + 1),
        'text',
        'maxlength="255" autofocus',
      ) +
        field('颜色', 'color', old?.color || colors[groups.length % colors.length], 'color') +
        input('标记大小', 'size', old?.size ?? 3, 1, 10) +
        input('标签字号', 'fontSize', old?.fontSize ?? 14, 8, 72) +
        toggle('visible', '显示此组', old?.visible ?? true),
      '确定',
      (v) => {
        if (!old) {
          s.group = groups.length
          s.point = -1
        }
        edit(
          {
            op: 'count',
            action: old ? 'setGroup' : 'newGroup',
            group: s.group,
            name: v.name,
            color: v.color,
            size: +v.size,
            fontSize: +v.fontSize,
            visible: !!v.visible,
          },
          label,
        )
      },
    )
    return true
  }
  if (action === 'auto') {
    const pos = Object.fromEntries(groups.map((group, k) => [k, group.name + ' · ' + group.points.length]))
    showDialog(
      '从选区自动计数',
      choose('添加到', 'target', { ...pos, new: '+  新建计数组' }, 'new') + featureInputs(),
      '创建计数点',
      (v) => {
        const create = v.target === 'new'
        const ops = []
        if (create) ops.push({ op: 'count', action: 'newGroup' })
        const group = create ? groups.length : +v.target
        if (!create && !groups[group].visible)
          ops.push({ op: 'count', action: 'setGroup', group, visible: true })
        ops.push({ op: 'count', action: 'fromSelection', group, ...featureValues(v) })
        edit(ops, '从选区自动计数')
        s.group = group
        s.point = -1
        s.hideCount = false
        requestAnimationFrame(() => h.cmd('tool-count'))
      },
    )
    return true
  }
  if (action === 'record') {
    const params =
      choose('测量对象', 'kind', kinds, chosen) +
      field('标签', 'label', '测量 ' + (n + 1), 'text', 'maxlength="255" autofocus') +
      featureInputs() +
      `<div data-kind="selection">${toggle('histogram', '包含灰度直方图（256 档）')}</div><div data-kind="sampler">${choose('取样大小', 'diameter', diameters, String(s.diameter))}</div>`
    showDialog(
      '记录测量',
      params +
        `<div class="note">测量比例　${decimal(scale.pixels)} px = ${decimal(scale.length)} ${escape(scale.units)}<br>日志保存在文档里的 PhotoSuper 数据区。可另存表格。</div>`,
      '记录',
      (v) => {
        edit(
          {
            op: 'measurement',
            action: 'record',
            kind: v.kind,
            label: v.label,
            date: new Date().toISOString(),
            document: tab().name.slice(0, 255),
            ...(v.kind === 'selection' && { ...featureValues(v), histogram: !!v.histogram }),
            ...(v.kind === 'sampler' && { diameter: +v.diameter }),
          },
          '记录测量',
        )
        s.log = n
        show('log')
      },
      modePicker,
    )
    return true
  }
  if (action === 'scale') {
    let list = presets()
    const last = d.rulerPoints ? rulerData(d.rulerPoints, scale).pixels : null
    const choices = () => ({
      custom: '自定',
      pixel: '默认 · 像素',
      ...(last && { line: '使用当前测量线' }),
      ...Object.fromEntries(list.map((a, i) => ['preset' + i, a.name])),
    })
    const first = last ? 'line' : 'custom'
    const init = last || scale.pixels
    showDialog(
      '设置测量比例',
      choose('预设', 'preset', choices(), first) +
        input('像素长度', 'pixels', init, 1e-6, 1e9, true) +
        input('实际长度', 'length', scale.length, 1e-12, 1e12, true) +
        field('实际单位', 'units', scale.units, 'text', 'maxlength="32"') +
        `<label class="field"><span>存为预设</span><input name="presetName" maxlength="64" placeholder="可留空，仅用于本图"></label>
      <div class="row"><span class="note" id="unitRatio"></span><button type="button" id="removeScale">删除此预设</button></div>
      <div class="note">比例适用于 PhotoSuper 测量。${d.nativeMeasureScale ? '文件内已有的 Photoshop 测量比例会原样保留。' : '可置入可见比例标记供其他应用使用。'}</div>`,
      '确定',
      (v) => {
        const value = { pixels: +v.pixels, length: +v.length, units: v.units.trim() }
        edit(
          value.pixels === 1 && value.length === 1 && value.units === 'px'
            ? { op: 'measurement', action: 'resetScale' }
            : { op: 'measurement', action: 'scale', scale: value },
          '设置测量比例',
        )
        const name = v.presetName.trim()
        if (name) savePresets([{ name, ...value }, ...list.filter((e) => e.name !== name)].slice(0, 100))
      },
      (form) => {
        const el = form.elements
        const summary = () => {
          $('#unitRatio').textContent =
            `1 px = ${decimal(+el.namedItem('length').value / +el.pixels.value, 6)} ${el.units.value}`
          $('#removeScale').disabled = !el.preset.value.startsWith('preset')
        }
        el.preset.onchange = () => {
          const v = el.preset.value
          const entry =
            v === 'pixel'
              ? defaultScale
              : v === 'line'
                ? { ...scale, pixels: last }
                : list[+v.slice(6)] || scale
          for (const key of ['pixels', 'length', 'units']) el.namedItem(key).value = entry[key]
          summary()
        }
        form.oninput = summary
        $('#removeScale').onclick = () => {
          list.splice(+el.preset.value.slice(6), 1)
          savePresets(list)
          el.preset.innerHTML = options(choices(), 'custom')
          summary()
        }
        summary()
      },
    )
    return true
  }
  if (action === 'marker') {
    const value = Number((d.width * 0.2 * scaleFactor(scale)).toPrecision(3))
    const size = Math.max(9, Math.round(Math.min(80, d.height / 34)))
    showDialog(
      '置入比例标记',
      input('长度（' + escape(scale.units) + '）', 'length', value, 1e-12, 1e12, true) +
        choose(
          '位置',
          'corner',
          { 'bottom-right': '右下角', 'bottom-left': '左下角', 'top-left': '左上角', 'top-right': '右上角' },
          'bottom-right',
        ) +
        input('边距 px', 'margin', Math.min(20, Math.floor(Math.min(d.width, d.height) * 0.04)), 0, 16384) +
        input('线条粗细', 'thickness', Math.max(1, Math.round(d.height / 200)), 1, 1024) +
        field('颜色', 'color', '#ffffff', 'color') +
        toggle('caption', '添加可编辑的文字标签', true) +
        input('字号 px', 'fontSize', size, 1, 1024, true) +
        `<div class="note" id="barWidth"></div>`,
      '置入',
      (v) =>
        apply(
          {
            op: 'scaleMarker',
            length: +v.length,
            color: v.color,
            corner: v.corner,
            margin: +v.margin,
            thickness: +v.thickness,
            fontSize: +v.fontSize,
            caption: !!v.caption,
          },
          '置入比例标记',
        ),
      (form) => {
        form.oninput = () => {
          $('#barWidth').textContent =
            '形状图层宽度　' +
            decimal(+form.elements.namedItem('length').value / scaleFactor(scale), 4) +
            ' px'
        }
        form.oninput()
      },
    )
    return true
  }
  if (action === 'export') {
    const items = { log: '测量日志', notes: '注释', overview: '标注与坐标', ...kinds }
    showDialog(
      '导出测量数据',
      choose('数据', 'kind', items, s.panel === 'notes' ? 'notes' : n ? 'log' : chosen) +
        choose('格式', 'format', { csv: 'CSV 表格', tsv: '制表符分隔', json: 'JSON' }, 'csv') +
        featureInputs() +
        `<div data-kind="sampler">${choose('取样大小', 'diameter', diameters, String(s.diameter))}</div>
      <div data-kind="selection">${toggle('histogram', '包含灰度直方图')}</div>
      <div class="note">导出标注或注释会包括原文和作者。分享前请检查内容。</div>`,
      '导出',
      async (v) => {
        const report = analysisReport(d, {
          kind: v.kind,
          ...(v.kind === 'selection' && { ...featureValues(v), histogram: !!v.histogram }),
          ...(v.kind === 'sampler' && { diameter: +v.diameter }),
        })
        const bytes = reportBytes(report, v.format)
        const type = { csv: 'text/csv', tsv: 'text/tab-separated-values', json: 'application/json' }[v.format]
        return download(
          tab().name.replace(/\.[^.]+$/, '') + '-' + items[v.kind] + '.' + v.format,
          bytes,
          type,
        )
      },
      modePicker,
    )
    return true
  }
  if (action === 'table') {
    fullTable(h, s)
    return true
  }
  return false
}

export function rowDetail(item, short = false) {
  const { row, scale } = item
  const fields = Object.keys(row).filter(
    (k) => k !== 'type' && row[k] != null && k !== 'summary' && k !== 'index' && k !== 'histogram',
  )
  const fmt = (value) =>
    typeof value === 'number'
      ? decimal(value, 4)
      : Array.isArray(value)
        ? value.map(fmt).join('  ')
        : typeof value === 'boolean'
          ? value
            ? '是'
            : '否'
          : String(value)
  const label = (k) => `<span>${summaries[k] || escape(k)}</span><b>${escape(fmt(row[k]))}</b>`
  const kind = kinds[row.type] || '测量'
  const tag = row.summary ? ' · 合计' : row.index != null ? ' #' + row.index : ''
  if (short)
    return escape(
      kind +
        tag +
        (row.hex
          ? '　' + row.hex
          : row.type === 'count'
            ? '　' + row.count
            : row.length
              ? '　' + decimal(row.length) + scale.units
              : row.area
                ? '　' + decimal(row.area) + scale.units + '²'
                : ''),
    )
  const hist = row.histogram
  const chart = hist && Array.isArray(hist) ? sparkline(hist) : ''
  return `<div class="analysisGroup"><b>${escape(kind + tag)}</b>${escape(scale.units)} · ${decimal(scale.length)} / ${decimal(scale.pixels)} px</div>${chart}<div class="measureList">${fields.map(label).join('')}</div><span class="note">${escape(item.document)}<br>${escape(item.date)}</span>`
}
function sparkline(hist) {
  const max = Math.max(...hist, 1)
  const lines = hist.map((v, i) => `M ${i} 56 v ${(-55 * v) / max}`).join(' ')
  return `<svg viewBox="0 0 256 56" class="analysisHist" role="img" aria-label="灰度直方图"><path d="${lines}" fill="none" stroke="currentColor"/></svg>`
}
function fullTable(h, s) {
  const log = h.tab().doc.measureLog || []
  check(log.length, '请先记录测量')
  const rows = log.map(({ label, date, document, scale, row }, i) => ({
    id: i + 1,
    label,
    type: kinds[row.type] || row.type,
    document,
    date,
    units: scale.units,
    factor: scaleFactor(scale),
    ...Object.fromEntries(Object.entries(row).filter(([k]) => k !== 'type' && k !== 'histogram')),
  }))
  const keys = [...new Set(rows.flatMap(Object.keys))]
  const names = {
    id: '序号',
    label: '标签',
    type: '工具',
    document: '文档',
    date: '时间',
    units: '单位',
    factor: '每像素',
    ...summaries,
  }
  const size = 80
  let page = Math.floor(s.log / size),
    order = 1,
    key = 'id',
    items = rows.slice()
  const value = (v) =>
    typeof v === 'number'
      ? decimal(v, 5)
      : Array.isArray(v)
        ? v.map(value).join(' ')
        : typeof v === 'boolean'
          ? v
            ? '是'
            : '否'
          : (v ?? '')
  showDialog(
    '测量日志',
    `<div class="analysisTableHead"><input type="search" placeholder="查找标签、文档或工具…" aria-label="查找测量数据">
 <button type="button" data-back>上一页</button><span></span><button type="button" data-next>下一页</button><button type="button" data-export>导出筛选结果</button></div>
 <div class="analysisTable"><table><thead></thead><tbody></tbody></table></div><div class="note">点按列名排序，选择行后点按确定在日志面板查看完整记录。</div>`,
    '确定',
    () => {
      h.show('log')
    },
    (form) => {
      const find = (k) => form.querySelector(k)
      function render() {
        const last = Math.max(0, Math.floor((items.length - 1) / size))
        page = Math.max(0, Math.min(last, page))
        find('[data-back]').disabled = page === 0
        find('[data-next]').disabled = page >= last
        find('.analysisTableHead span').textContent = `${page + 1} / ${last + 1}　${items.length} 条`
        find('thead').innerHTML =
          '<tr>' +
          keys
            .map(
              (k, i) =>
                `<th><button type="button" data-col="${i}">${escape(Object.hasOwn(names, k) ? names[k] : k)}${key === k ? (order === 1 ? ' ↑' : ' ↓') : ''}</button></th>`,
            )
            .join('') +
          '</tr>'
        find('tbody').innerHTML = items
          .slice(page * size, page * size + size)
          .map(
            (r) =>
              `<tr data-row="${r.id - 1}" aria-selected="${s.log === r.id - 1}">${keys.map((k) => '<td>' + escape(value(r[k])) + '</td>').join('')}</tr>`,
          )
          .join('')
      }
      function sort() {
        const search = find('input').value.toLowerCase()
        items = rows.filter((r) =>
          [r.label, r.document, r.type].some((v) => String(v).toLowerCase().includes(search)),
        )
        items.sort((x, y) => {
          const a = x[key],
            b = y[key]
          if (a == null || b == null) return Number(a == null) - Number(b == null)
          return (
            order *
            (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)))
          )
        })
        page = 0
        render()
      }
      find('thead').onclick = (e) => {
        const col = e.target.closest('button')?.dataset.col
        if (col == null) return
        order = keys[+col] === key ? -order : 1
        key = keys[+col]
        sort()
      }
      find('tbody').onclick = (e) => {
        const row = e.target.closest('tr')
        if (!row) return
        find('tr[aria-selected=true]')?.setAttribute('aria-selected', 'false')
        row.setAttribute('aria-selected', 'true')
        s.log = +row.dataset.row
      }
      find('[data-export]').onclick = () =>
        h.safe(() =>
          h.download(
            '测量日志.csv',
            reportBytes({ kind: 'log', rows: items.map((v) => log[v.id - 1]) }, 'csv'),
            'text/csv',
          ),
        )
      find('[data-back]').onclick = () => {
        page--
        render()
      }
      find('[data-next]').onclick = () => {
        page++
        render()
      }
      find('input').oninput = sort
      render()
    },
  )
}
