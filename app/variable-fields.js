import { escape, options, choose } from './ui.js'
import { typeNames } from '../core/document.js'
import { variableDefaults } from '../core/variables.js'
import { columns } from '../core/variable-table.js'

const kinds = { visibility: '可见性', text: '文字替换', pixel: '像素替换' }
const btn = (cmd, label, more = '') => `<button type="button" data-var="${cmd}" ${more}>${label}</button>`
const checkbox = (name, label, checked = false) =>
  `<label class="vCheck"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}> ${label}</label>`

export function variableMarkup() {
  return `<section class="variablePanel">
 <div class="vTool"><div class="vTabs">${btn('define', '定义')}${btn('sets', '数据组')}${btn('export', '批量导出')}</div>
 <span class="vSpace"></span>${btn('undo', '撤销')}${btn('redo', '重做')}<i></i>
 ${btn('table', '导入表格…')}${btn('images', '添加图片…')}
 <input hidden type=file accept=".csv,.tsv,.txt" data-tablefile><input hidden multiple type=file data-pictures></div>
 <div class="vMain"><section class="vViewer">
 <div class="vTool vNav">${btn('prev', '‹', 'aria-label="上一组"')}<select aria-label="预览数据组" data-pick></select>${btn('next', '›', 'aria-label="下一组"')}
 <span class="vSpace"></span>${checkbox('preview', '预览', true)}${btn('base', '看母版')}</div>
 <div class="vView"><canvas aria-label="数据组效果"></canvas></div>
 <div class="vStatus" role="status"></div></section>
 <section class="vConfig" aria-label="模板设置"></section></div>
 <section class="vSheet"><div class="vTool"><strong data-set-count></strong>
 <span class="vPage" hidden>${btn('previousPage', '‹', 'aria-label="上一页"')}<span></span>${btn('nextPage', '›', 'aria-label="下一页"')}</span>
 ${btn('add', '＋ 新建')}${btn('copy', '复制')}${btn('remove', '删除')}${btn('up', '上移')}${btn('down', '下移')}
 <span class="vSpace"></span><input type=search placeholder="筛选名称、内容…" aria-label="筛选数据组" data-filter>
 ${btn('csv', '导出表格…')}</div><div class="vRows"></div></section>
 </section>`
}
export function layerFields(d, all, info, layerId, type) {
  const formLayers = [...all].reverse()
  const list = formLayers
    .map(
      (l) =>
        `<option value="${l.id}" ${layerId === l.id ? 'selected' : ''}>${info.bindings.some((b) => b.id === l.id) ? '＊ ' : ''}${escape(l.name)} · ${typeNames[l.type] || '图层'} #${l.id}</option>`,
    )
    .join('')
  const layer = all.find((l) => l.id === layerId)
  const choices = Object.fromEntries(
    Object.entries(kinds).filter(([key]) => key === 'visibility' || key === layer.type),
  )
  const current = info.bindings.find((b) => b.id === layerId && b.type === type)
  const column = info.bindings.filter((b) => b.type === type)
  const suggestions = [...new Set(column.map((b) => b.name))]
  const linkList = suggestions.map((k) => `<option value="${escape(k)}"></option>`).join('')
  const name =
    current?.name ||
    layer.name.replace(/[^\p{L}\p{M}\p{N}_:.-]/gu, '_').replace(/^[^_\p{L}:]/u, '_$&') +
      (type === 'visibility' ? '_visible' : '')
  const alignment = `<div class="vPosition" aria-label="对齐方式">${['top', 'middle', 'bottom'].map((v, y) => ['left', 'center', 'right'].map((a, x) => btn('pin', '', `aria-label="${['上', '中', '下'][y]}${['左', '中', '右'][x]}" aria-pressed="${a === (current?.align || 'center') && v === (current?.valign || 'middle')}" data-align="${a}" data-valign="${v}"`)).join('')).join('')}</div>`
  const defined = info.bindings
    .map(
      (b, i) =>
        `<button type=button data-binding="${i}" class="${b === current ? 'active' : ''}"><strong>${escape(b.name)}</strong><small>${kinds[b.type]} · ${escape(b.problem || b.layer)} ${b.problem ? '→ 重连' : ''}</small></button>`,
    )
    .join('')
  return `<div class="vField"><label>图层<select name="layer">${list}</select></label>
 ${choose('变量类型', 'type', choices, type)}
 <label>名称<input name="variable" value="${escape(name)}" list="existingVars" maxlength=255 autocomplete=off></label>
 <datalist id="existingVars">${linkList}</datalist>
 ${
   type === 'pixel'
     ? choose(
         '缩放',
         'method',
         { fit: '适合', fill: '填充', asIs: '原始大小', conform: '符合边界框' },
         current?.method || 'fit',
       ) +
       `<div class="vTool">${alignment}<div>${checkbox('clip', '裁切到边界框', current?.clip)}${current ? checkbox('resetFrame', '用当前尺寸重设图框') : ''}</div></div>`
     : ''
 }
 <p data-link></p>
 <div class="vTool">${btn('bind', current ? '更新绑定' : '定义变量', 'class="vKey"')}${current ? btn('unbind', '解绑') + btn('rename', '统一改名') : ''}</div></div>
 <h4>${info.columns} 个变量 · ${info.bindings.length} 处绑定</h4>
 <div class="vBound">${defined || '<p>指定名称定义变量。为多个图层选择相同的变量名，即可一起替换。</p>'}</div>`
}
export function dataFields(d, all, info, row, available) {
  if (!info.columns) return `<p>先选择图层，定义文字、可见性或像素变量。</p>${btn('define', '前往定义')}`
  const cols = [...columns(info.bindings)]
  const values = row?.values ?? variableDefaults(d, all)
  return `<div class="vField"><label>数据组名称<input name="rowName" maxlength=1024 value="${escape(row?.name || '')}" placeholder="输入新名称"></label>
 ${cols
   .map(([name, type], i) => {
     const v = values[name],
       tag = escape(name),
       n = 'value' + i
     let control
     if (type === 'visibility')
       control = `<select name="${n}">${options({ true: '显示', false: '隐藏' }, String(v))}</select>`
     else if (type === 'pixel')
       control = `<div class="vTool"><input name="${n}" list="vSource" value="${escape(v)}" placeholder="空白则不替换">${btn('browse', '选择…', `data-col="${i}"`)}</div>`
     else control = `<textarea rows="2" spellcheck="false" name="${n}">${escape(v)}</textarea>`
     return `<div class="vEntry"><div><label for="vField${i}">${tag}</label><small>${kinds[type]}</small></div>${control.replace('name=', `id="vField${i}" name=`)}</div>`
   })
   .join('')}
 <datalist id="vSource">${[...available.keys()].map((k) => `<option value="${escape(k)}"></option>`).join('')}</datalist>
 <div class="vTool">${btn('update', row ? '更新数据组' : '创建数据组', 'class="vKey"')}${row ? btn('discard', '还原此行') : ''}</div></div>`
}
export function exportFields(columns) {
  const text = columns
    .map(([k, t], i) =>
      t === 'text'
        ? `<label><span title="${escape(k)}">${escape(k)}</span><input name="width${i}" type="number" min="1" max="300000" step="any" placeholder="沿用母版长度"></label>`
        : '',
    )
    .join('')
  return `<div class="vField">
 ${choose('范围', 'scope', { all: '全部数据组', one: '当前数据组', filtered: '筛选结果' }, 'all')}
 ${choose('输出', 'format', { psd: '分层 PSD', psb: '大型文档 PSB', png: 'PNG', jpg: 'JPEG', webp: 'WebP' }, 'psd')}
 ${choose('保留数据', 'keep', { current: '仅此组', none: '移除所有变量与数据', all: '完整模板与全部数据' }, 'current')}
 <label data-edges hidden>最长边<input type=number name="edge" min=1 max=16384 placeholder="原始大小"></label>
 <p data-retention></p>
 ${
   text
     ? choose(
         '长文字',
         'textFit',
         { report: '提示超出位置', shrink: '等比缩小，保留可编辑文字', error: '遇到溢出时停止' },
         'report',
       ) +
       `<label data-scale hidden>最小比例 %<input name="minScale" type="number" min="10" max="100" value="40"></label>
 <details class="vLimits"><summary>点文字预留长度 · px</summary><p>留空时用母版文字长度。段落文字按原框重新排版。</p><div class="vField">${text}</div></details>
 <p data-fitnote></p>`
     : ''
 }
 <p>逐份复核，附预览图与清单。每次最多 256 组。</p>
 <div class="vSubmit"><div class="vTool">${btn('proof', '检查全部')}${btn('zip', '导出 ZIP…', 'class="vKey"')}</div>
 <div class="vProgress" hidden><progress></progress>${btn('stop', '停止')}</div></div>
 </div>`
}
export function tableFields(filename) {
  return `<h4>${escape(filename)}</h4><div class="vField">
 ${checkbox('first', '用第一列命名数据组')}
 ${checkbox('append', '保留现有数据组并追加')}
 <p data-import-info></p>${btn('read', '导入数据组', 'class="vKey"')}${btn('sets', '返回')}</div>`
}
export function downloadFields() {
  return `<div class="vField">${choose('文件格式', 'sheetFile', { csv: 'CSV · 逗号', tsv: 'TSV · 制表符' }, 'csv')}
 ${checkbox('names', '附加 $name 列供本应用回读')}
 <p>供 Photoshop 导入时，表头只保留变量名。用表格软件查看外部数据时，请将列作为纯文本导入。</p>
 ${btn('write', '保存表格…', 'class="vKey"')}${btn('sets', '返回')}</div>`
}
