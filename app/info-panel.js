import { escape as esc, showDialog, options } from './ui.js'
import { icon } from './icons.js'
import { fileInfo, exportInfo, templateEdit } from '../core/file-info.js'
import {
  infoFields,
  infoPages,
  infoLists,
  infoLocalized,
  privacyGroups,
  validLanguage,
} from '../core/info-fields.js'
import { applyOperation, snapshot } from '../core/document.js'
import { check } from '../core/surface.js'

const extra = {
  camera: '相机与 GPS',
  language: '多语言',
  privacy: '隐私与清理',
  review: '核对更改',
  xml: '原始 XMP',
}
const icons = {
  description: 'Info',
  rights: 'ShieldCheck',
  editorial: 'Tag',
  location: 'Crosshair',
  contact: 'Link2',
  access: 'Eye',
  origin: 'History',
  camera: 'Camera',
  language: 'Type',
  privacy: 'LockKeyhole',
  review: 'Check',
  xml: 'CodeXml',
}
const cameraLabels = {
  Make: '品牌',
  Model: '型号',
  Software: '软件',
  Orientation: '方向',
  DateTime: '文件时间',
  DateTimeOriginal: '拍摄时间',
  DateTimeDigitized: '数字化时间',
  OffsetTimeOriginal: '拍摄时区',
  FNumber: '光圈',
  ExposureTime: '快门 / 秒',
  ISOSpeedRatings: 'ISO',
  ExposureBiasValue: '曝光补偿',
  FocalLength: '焦距 / mm',
  FocalLengthIn35mmFilm: '35 mm 等效',
  Flash: '闪光灯',
  Lens: '镜头',
  LensMake: '镜头品牌',
  LensModel: '镜头型号',
  CameraOwnerName: '相机所有者',
  SerialNumber: '机身编号',
  LensSerialNumber: '镜头编号',
  PixelXDimension: '宽度',
  PixelYDimension: '高度',
  MeteringMode: '测光模式',
  ExposureProgram: '曝光程序',
  ColorSpace: '色彩空间',
  WhiteBalance: '白平衡',
}
const multiline = [
  'description',
  'usage',
  'instructions',
  'rights',
  'altText',
  'extendedDescription',
  'contactAddress',
]
const gpsNames = { latitude: '纬度', longitude: '经度', altitude: '海拔 / 米' }
const fields = Object.keys(infoFields)
const localeChoices = Object.fromEntries(infoLocalized.map((k) => [k, infoFields[k][0]]))
const pages = { ...Object.fromEntries(Object.entries(infoPages).map(([k, [label]]) => [k, label])), ...extra }
const display = (v) =>
  v == null ? '—' : Array.isArray(v) ? v.join(' / ') : v === true ? '是' : v === false ? '否' : String(v)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const resourceNames = {
  1028: 'IPTC',
  1033: '缩略图',
  1034: '版权状态',
  1035: '版权网址',
  1036: '缩略图',
  1058: 'EXIF',
  1059: 'EXIF 3',
  1060: 'XMP',
  1061: 'IPTC 摘要',
}
function rowHtml(k, info) {
  const [label, q, type] = infoFields[k],
    v = info.fields[k]
  const attr = 'data-info="' + k + '" id="fi-' + k + '" aria-label="' + label + '"'
  const text = esc(v),
    list = infoLists.has(type),
    large = list || multiline.includes(k)
  let content
  if (type === 'boolean')
    content =
      '<select ' +
      attr +
      '>' +
      options({ '': '未知', true: '受版权保护', false: '公有领域' }, String(v ?? '')) +
      '</select>'
  else if (type === 'rating')
    content = `<div class="fiStars" ${attr} data-value="${v ?? ''}">
   ${[-1, 1, 2, 3, 4, 5, 0].map((n) => `<button type="button" data-star="${n}" aria-label="${n === -1 ? '拒绝' : n === 0 ? '清除评级' : n + ' 星'}">${n === -1 ? '拒绝' : n === 0 ? '清除' : '★'}</button>`).join('')}</div>`
  else if (large)
    content = `<textarea ${attr} rows="${multiline.includes(k) ? 3 : 2}" ${list ? 'placeholder="每行一项"' : ''}>${list ? esc((v || []).join('\n')) : text}</textarea>`
  else
    content = `<input ${attr} type="text" value="${text}" ${type === 'date' ? 'placeholder="2026-01-01T12:00:00+08:00"' : type === 'urgency' ? 'inputmode="numeric" placeholder="0 – 9"' : ''}>`
  const translation = infoLocalized.includes(k)
    ? `<button type="button" data-translate="${k}" title="编辑其他语言">${Object.keys(info.localized[k] || {}).filter((x) => x !== 'x-default').length || ''} 译文</button>`
    : ''
  return `<div class="fiRow ${multiline.includes(k) || k === 'keywords' ? 'wide' : ''}" data-fi-key="${k}">
  <div><label for="fi-${k}" title="${q}">${label}</label>${translation}<span>${esc(info.origins[k])}</span></div>${content}
 </div>`
}
function table(records) {
  return (
    '<dl class="fiTable">' +
    records
      .map(([name, value]) => '<dt>' + esc(name) + '</dt><dd>' + esc(display(value)) + '</dd>')
      .join('') +
    '</dl>'
  )
}
function extraPages(info) {
  const camera = Object.entries(info.camera)
  const geo = Object.entries(gpsNames)
    .map(
      ([k, label]) =>
        `<label>${label}<input type="text" inputmode="decimal" data-coordinate="${k}" value="${esc(info.gps?.[k])}"></label>`,
    )
    .join('')
  return `<section data-fi-page="camera">
  <div class="fiBlock"><b>GPS 坐标</b><button type="button" data-clear-gps>清除坐标</button></div>
  <div class="fiGps">${geo}</div>
  <div class="note">使用十进制度。南纬和西经填负数，海拔可留空。修改坐标会替换旧的 GPS 目录。</div>
  <h4>相机数据</h4>
  ${camera.length ? table(camera.map(([k, v]) => [cameraLabels[k] || k, v])) : '<p class="note">文档没有可显示的拍摄参数。</p>'}
 </section>
 <section data-fi-page="language">
   <div class="fiBlock"><select data-lang-key aria-label="选择翻译字段">${options(localeChoices, 'title')}</select><span class="note">默认值在对应栏目修改</span></div>
   <div class="fiLocale"></div>
   <div class="fiBlock"><input data-lang-code placeholder="zh-CN" list="fiLanguages" aria-label="语言代码">
     <datalist id="fiLanguages">${['zh-CN', 'zh-TW', 'en', 'en-US', 'ja', 'ko', 'fr', 'de', 'es'].map((lang) => '<option>' + lang + '</option>').join('')}</datalist>
     <button type="button" data-lang-add>${icon('Plus', 14)} 添加语言</button>
   </div>
 </section>
 <section data-fi-page="privacy">
   <p class="note">选择要从当前文档移除的记录，确定前可在「核对更改」检查。勾选的内容会先清除，本次新填写的字段随后写入。</p>
   <div class="fiPrivacy">${Object.entries(privacyGroups)
     .map(([k, v]) => `<label><input type="checkbox" data-strip="${k}">${v}</label>`)
     .join('')}</div>
   <h4>清理范围</h4>
   <p class="note">仅处理当前文档的对应记录。图层文字、嵌入或链接文件、相机原稿、其他 TIFF 页面、版本记录及私有字段可能还包含个人信息。如需仅分享像素，可导出不含文件简介的图像。</p>
 </section>
 <section data-fi-page="review"><div class="fiReview"></div></section>
 <section data-fi-page="xml"><div class="fiBlock"><b>当前 XMP 预览</b><button data-original-xml type="button">查看修改前</button></div><textarea class="fiXml" readonly aria-label="XMP 数据包" spellcheck="false"></textarea></section>`
}
function markup(info, name) {
  const nav = Object.entries(pages)
    .map(
      ([k, title]) =>
        `<button type="button" data-fi-tab="${k}">${icon(icons[k], 15)} ${title} <i></i></button>`,
    )
    .join('')
  const inputs = Object.entries(infoPages)
    .map(
      ([k, [, keys]]) =>
        `<section data-fi-page="${k}"><div class="fiGrid">${keys
          .split(' ')
          .map((id) => rowHtml(id, info))
          .join('')}</div></section>`,
    )
    .join('')
  return `<div class="fileInfo">
    <aside><label class="fiSearch">${icon('Search', 14)}<input type="search" placeholder="查找字段" aria-label="查找字段"></label>
      <nav>${nav}</nav>
    </aside>
    <div class="fiPane">
     <header><strong></strong><span>${esc(name)}</span></header>
     <div class="fiScroll">${inputs}${extraPages(info)}<section data-fi-page="filter"></section></div>
     <div class="fiBottom">
       <div class="fiNotifications" role="status"></div>
       <div class="fiBlock"><select data-fi-legacy aria-label="旧格式写入策略">${options({ auto: '自动同步旧格式', strict: '旧格式有损时停止', preserve: '保留旧格式副本' }, 'auto')}</select>
       <button type="button" data-review>核对更改</button></div>
     </div>
    </div>
  </div><div class="fiExchange">
    <input type="file" hidden accept=".xmp" data-fi-upload>
    <button type="button" data-fi-import>${icon('FolderOpen', 15)}导入模板</button>
    <select data-fi-format aria-label="导出内容">${options({ template: '文件简介模板', rights: '仅版权与作者', packet: '完整 XMP（可能含 GPS）' }, 'template')}</select>
    <button type="button" data-fi-export>${icon('Download', 15)}导出</button>
  </div>`
}
function details(before, after) {
  const changes = []
  for (const k of fields)
    if (!same(before.fields[k], after.fields[k]))
      changes.push([infoFields[k][0], display(before.fields[k]) + ' → ' + display(after.fields[k])])
  for (const k of infoLocalized) {
    for (const lang of new Set([
      ...Object.keys(before.localized[k] || {}),
      ...Object.keys(after.localized[k] || {}),
    ])) {
      if (lang === 'x-default' || before.localized[k]?.[lang] === after.localized[k]?.[lang]) continue
      changes.push([
        infoFields[k][0] + ' · ' + lang,
        display(before.localized[k]?.[lang]) + ' → ' + display(after.localized[k]?.[lang]),
      ])
    }
  }
  if (!same(before.gps, after.gps) || before.hasGps !== after.hasGps)
    changes.push(['GPS', after.hasGps ? '更新位置' : '清除坐标'])
  if (before.history !== after.history) changes.push(['编辑记录', before.history + ' → ' + after.history])
  if (before.thumbnail && !after.thumbnail) changes.push(['缩略图', '已移除'])
  const sizes = [...new Set([...Object.keys(before.resources), ...Object.keys(after.resources)])].map(
    (id) => {
      const size = after.resources[id],
        old = before.resources[id]
      return [resourceNames[id], size ? (old && old !== size ? old + ' → ' : '') + size + ' B' : '已移除']
    },
  )
  const conflicts = after.conflicts.map(({ field, primary, other }) => [
    infoFields[field][0],
    primary +
      ' · ' +
      display(after.sources[primary][field]) +
      '\n' +
      other +
      ' · ' +
      display(after.sources[other][field]),
  ])
  return `<h4>字段变化</h4>${changes.length ? table(changes) : '<p class="note">字段值没有变化。</p>'}
  ${conflicts.length ? '<h4>不同来源的值</h4>' + table(conflicts) : ''}
  <h4>图像资源</h4>${sizes.length ? table(sizes) : '<p class="note">没有文件简介记录。</p>'}`
}

function inputValue(el, k) {
  const type = infoFields[k][2]
  if (type === 'rating') return el.dataset.value === '' ? null : Number(el.dataset.value)
  const value = el.value
  if (value === '') return null
  if (infoLists.has(type)) {
    const list = value
      .split(k === 'keywords' ? /[\r\n；;]+/ : /[\r\n]+/)
      .map((x) => x.trim())
      .filter(Boolean)
    return list.length ? list : null
  }
  return type === 'boolean' ? value === 'true' : type === 'urgency' ? Number(value) : value
}
function updateStars(el, v) {
  el.dataset.value = v ?? ''
  for (const b of el.querySelectorAll('button')) {
    const n = +b.dataset.star
    b.classList.toggle('on', n === v || (n > 0 && n <= v))
    b.setAttribute('aria-pressed', String(n === v))
  }
}
export function infoPanel({ doc, name, apply, download }) {
  const settings = { gps: true, details: true, raw: true }
  const info = fileInfo(doc, settings)
  const values = {},
    localized = {},
    geo = { ...info.gps }
  let page = 'description',
    edit,
    activeLang = 'title',
    timer,
    clock = 0,
    original = false
  const touched = new Set()
  function setup(form) {
    const q = (s) => form.querySelector(s),
      all = (s) => Array.from(form.querySelectorAll(s))
    const read = (k) => q('[data-info="' + k + '"]')
    const panel = q('.fileInfo'),
      status = q('.fiNotifications'),
      error = q('#formerror')
    q('.actions').prepend(q('.fiExchange'))
    const fail = (e) => {
      error.textContent = e.message || String(e)
    }
    function build() {
      const keys = Object.keys(values),
        gps = touched.has('camera')
      const remove = all('[data-strip]:checked').map((el) => el.dataset.strip)
      const langs = Object.fromEntries(Object.entries(localized).filter(([, v]) => Object.keys(v).length))
      if (!(keys.length || Object.keys(langs).length || gps || remove.length)) return
      const op = { op: 'metadata' }
      if (keys.length) op.fields = { ...values }
      if (remove.length) op.remove = remove
      if (Object.keys(langs).length) op.localized = langs
      if (gps) {
        const point = {}
        for (const k in gpsNames) {
          const input = q('[data-coordinate="' + k + '"]').value.trim()
          if (input !== '') {
            check(/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(input), '请使用十进制度填写经纬度和海拔')
            point[k] = Number(input)
          }
        }
        if (Object.keys(point).length) {
          check('latitude' in point && 'longitude' in point, '请同时填写经度和纬度')
          op.gps = point
        } else op.gps = null
      }
      const legacy = q('[data-fi-legacy]').value
      if (legacy !== 'auto') op.legacy = legacy
      return op
    }
    function preview() {
      clearTimeout(timer)
      const op = build()
      if (!op) return { doc, after: info }
      const copy = snapshot(doc)
      applyOperation(copy, op)
      return {
        doc: copy,
        after: fileInfo(copy, settings),
        op: copy.metadataEdits !== doc.metadataEdits ? op : null,
      }
    }
    function refresh() {
      error.textContent = ''
      try {
        const { after, op } = preview()
        const n =
          Object.keys(values).length +
          Object.keys(localized).length +
          Number(touched.has('camera')) +
          (op?.remove?.length || 0)
        const tokens = [
          after.resources[1060] ? 'XMP' : '',
          after.resources[1028] ? 'IPTC' + (after.digest === 'match' ? ' ✓' : '') : '',
          after.resources[1058] || after.resources[1059] ? 'EXIF' : '',
          after.hasGps ? '含 GPS' : '',
        ].filter(Boolean)
        status.textContent = after.warnings.join(' · ') || tokens.join('　') || '未附加文件简介'
        status.classList.toggle('warn', !!after.warnings.length)
        q('[data-review]').textContent = '核对更改' + (op ? '  ·  ' + n : '')
        if (page === 'review') q('.fiReview').innerHTML = details(info, after)
        if (page === 'xml') q('.fiXml').value = (original ? info.xml : after.xml) || '没有 XMP 数据包'
        q('.primary').disabled = !!op && !doc.compatibility.editable
      } catch (e) {
        if (page === 'review') q('.fiReview').textContent = '请先修正输入内容'
        if (page === 'xml') q('.fiXml').value = ''
        status.textContent = ''
        fail(e)
      }
    }
    function schedule() {
      clearTimeout(timer)
      timer = setTimeout(refresh, 210)
      for (const [key, [, list]] of Object.entries(infoPages))
        q('[data-fi-tab="' + key + '"]').classList.toggle(
          'edited',
          list.split(' ').some((k) => Object.hasOwn(values, k)),
        )
      q('[data-fi-tab="language"]').classList.toggle(
        'edited',
        Object.values(localized).some((o) => Object.keys(o).length),
      )
      q('[data-fi-tab="privacy"]').classList.toggle('edited', !!q('[data-strip]:checked'))
      q('[data-fi-tab="camera"]').classList.toggle('edited', touched.has('camera'))
    }
    function visit(key, focus = false) {
      if (key !== 'filter') q('.fiSearch input').value = ''
      page = key
      for (const el of all('[data-fi-tab]')) el.setAttribute('aria-current', String(el.dataset.fiTab === key))
      for (const el of all('[data-fi-page]')) el.hidden = el.dataset.fiPage !== key
      q('.fiPane strong').textContent = pages[key] || '查找字段'
      q('.fiScroll').scrollTop = 0
      if (key === 'language') renderLang()
      if (focus) q('[data-fi-tab="' + key + '"]')?.focus()
      refresh()
    }
    function changeValue(k, v, force = false) {
      if (!force && same(info.fields[k] ?? null, v)) delete values[k]
      else values[k] = v
      read(k).closest('.fiRow').classList.toggle('edited', Object.hasOwn(values, k))
      schedule()
    }
    function changeLang(key, lang, value) {
      const edits = (localized[key] ??= {})
      if ((info.localized[key]?.[lang] ?? null) === value) delete edits[lang]
      else edits[lang] = value
      schedule()
    }
    function renderLang(append) {
      q('[data-lang-key]').value = activeLang
      const key = activeLang
      const raw = Object.hasOwn(values, key) && values[key] === null ? {} : info.localized[key]
      const list = { ...raw, ...localized[key] }
      if (append) list[append] ??= ''
      const lang = q('.fiLocale')
      lang.innerHTML = `<label>x-default<textarea readonly></textarea></label>`
      lang.querySelector('textarea').value =
        (Object.hasOwn(values, key) ? values[key] : info.fields[key]) || ''
      for (const [code, value] of Object.entries(list)) {
        if (code.toLowerCase() === 'x-default' || value == null) continue
        const row = document.createElement('div')
        row.innerHTML = `<label>${esc(code)}<textarea aria-label="${esc(code)}"></textarea></label><button type="button" aria-label="删除译文">${icon('Trash2', 14)}</button>`
        const input = row.querySelector('textarea')
        input.value = value
        input.oninput = () => changeLang(key, code, input.value || null)
        row.querySelector('button').onclick = () => {
          changeLang(key, code, null)
          renderLang()
        }
        lang.append(row)
        if (append === code) input.focus()
      }
    }
    function addLang() {
      const code = q('[data-lang-code]').value.trim()
      if (!validLanguage.test(code) || code.toLowerCase() === 'x-default')
        return fail(Error('请输入语言代码，例如 zh-CN 或 en'))
      const known = { ...info.localized[activeLang], ...localized[activeLang] }
      const actual = Object.keys(known).find((k) => k.toLowerCase() === code.toLowerCase()) || code
      q('[data-lang-code]').value = ''
      error.textContent = ''
      renderLang(actual)
    }
    q('[data-lang-key]').onchange = (e) => {
      activeLang = e.target.value
      renderLang()
    }
    q('[data-lang-code]').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) {
        e.preventDefault()
        addLang()
      }
    }
    q('[data-lang-add]').onclick = addLang
    for (const b of all('[data-translate]'))
      b.onclick = () => {
        activeLang = b.dataset.translate
        visit('language')
      }
    for (const [i, b] of all('[data-fi-tab]').entries()) {
      b.onclick = () => visit(b.dataset.fiTab)
      b.onkeydown = (e) => {
        if (!['ArrowUp', 'ArrowDown'].includes(e.key)) return
        e.preventDefault()
        const list = Object.keys(pages)
        visit(list[(i + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length], true)
      }
    }
    for (const k of fields) {
      const el = read(k)
      if (k === 'rating') {
        updateStars(el, info.fields.rating)
        el.onclick = (e) => {
          const star = e.target.closest('[data-star]')
          if (!star) return
          const rating = +star.dataset.star || null
          updateStars(el, rating)
          changeValue(k, rating)
        }
      } else el.oninput = () => changeValue(k, inputValue(el, k))
    }
    for (const el of all('[data-coordinate]'))
      el.oninput = () => {
        const v = el.value.trim(),
          k = el.dataset.coordinate
        if (!v) delete geo[k]
        else geo[k] = Number(v)
        if (Object.keys(gpsNames).some((name) => geo[name] !== info.gps?.[name])) touched.add('camera')
        else touched.delete('camera')
        schedule()
      }
    q('[data-clear-gps]').onclick = () => {
      for (const el of all('[data-coordinate]')) {
        el.value = ''
        delete geo[el.dataset.coordinate]
      }
      if (info.hasGps) touched.add('camera')
      else touched.delete('camera')
      schedule()
    }
    q('[data-review]').onclick = () => visit('review')
    q('[data-original-xml]').onclick = (e) => {
      original = !original
      e.currentTarget.textContent = original ? '查看修改后' : '查看修改前'
      refresh()
    }
    for (const el of all('[data-strip]'))
      el.onchange = () => {
        if (el.dataset.strip === 'all')
          for (const c of all('[data-strip]')) if (c !== el) c.disabled = el.checked
        schedule()
      }
    q('[data-fi-legacy]').onchange = schedule
    q('.fiSearch input').oninput = (e) => {
      const query = e.target.value.trim().toLowerCase()
      if (!query) return visit('description')
      visit('filter')
      const list = fields.filter((k) =>
        [k, ...infoFields[k].slice(0, 2)].join(' ').toLowerCase().includes(query),
      )
      const section = q('[data-fi-page="filter"]')
      section.innerHTML =
        list
          .map(
            (k) =>
              `<button type="button" data-open="${k}">${esc(infoFields[k][0])}<small>${esc(infoFields[k][1])}</small>${icon('ChevronRight', 14)}</button>`,
          )
          .join('') || '<span class="note">没有匹配字段</span>'
      for (const b of section.querySelectorAll('button'))
        b.onclick = () => {
          const k = b.dataset.open
          visit(read(k).closest('section').dataset.fiPage)
          read(k).focus()
        }
    }
    q('[data-fi-import]').onclick = () => q('[data-fi-upload]').click()
    q('[data-fi-upload]').onchange = async (e) => {
      try {
        const file = e.target.files[0]
        e.target.value = ''
        if (!file) return
        check(file.size <= 16 * 1024 * 1024, '模板超过 16 MiB')
        const stamp = ++clock
        const op = templateEdit(new Uint8Array(await file.arrayBuffer()))
        if (!form.isConnected || stamp !== clock) return
        for (const [k, v] of Object.entries(op.fields)) {
          const el = read(k)
          if (k === 'rating') updateStars(el, v)
          else el.value = Array.isArray(v) ? v.join('\n') : String(v ?? '')
          changeValue(k, v, true)
        }
        for (const [k, langs] of Object.entries(op.localized))
          for (const [lang, v] of Object.entries(langs)) if (lang !== 'x-default') changeLang(k, lang, v)
        visit('review')
      } catch (e) {
        fail(e)
      }
    }
    q('[data-fi-export]').onclick = async () => {
      try {
        const format = q('[data-fi-format]').value
        const { doc } = preview()
        await download(
          name.replace(/\.[^.]*$/, '') + '-' + format + '.xmp',
          exportInfo(doc, format),
          'application/rdf+xml',
        )
      } catch (e) {
        fail(e)
      }
    }
    panel.onkeydown = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
        e.preventDefault()
        form.requestSubmit()
      }
    }
    form.closest('dialog').addEventListener(
      'close',
      () => {
        clock++
        clearTimeout(timer)
      },
      { once: true },
    )
    edit = () => {
      const { op } = preview()
      if (op) apply(op, '文件简介')
    }
    visit('description')
    read('title').focus()
  }
  showDialog('文件简介', markup(info, name), '确定', () => edit(), setup)
}
