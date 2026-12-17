import { describeOperation, searchOperations, availableKinds } from '../cli/operation-guide.js'
import { appendOperations } from '../core/references.js'

export const operationBookCSS = `
.ps-console .reference{display:grid;grid-template-columns:248px 1fr;gap:16px;height:clamp(380px,61vh,555px);padding:16px 18px}
.ps-console .reference .index-list,.ps-console .reference .detail-list{padding:6px 0;min-height:0;overflow:auto;overscroll-behavior:contain}
.ps-console .reference input{width:100%;height:33px;font:inherit;border:1px solid #4e5358;border-radius:7px;padding:4px 10px;color:#e9e9ed;background:#181a1d;margin:0 0 7px}
.ps-console .reference input:focus{outline:1px solid #86e5c4;outline-offset:0}
.ps-console .index-list button{display:flex;width:100%;gap:5px;padding:7px 9px;justify-content:space-between;align-items:baseline}
.ps-console .index-list button span{overflow:hidden;text-overflow:ellipsis}
.ps-console .index-list button code{font:11px ui-monospace,monospace;color:#b6bbc0}
.ps-console .index-list button[aria-pressed=true]{background:#324c45;color:#a1f3d4}
.ps-console .index-list label{display:block;font-size:11px;color:#a8adb7;padding:13px 9px 5px}
.ps-console .index-list label:first-child{padding-top:0}
.ps-console .reference .module{padding:0}
.ps-console .reference pre{font-size:12px;line-height:1.6;color:#a2e6ce;padding:11px 14px;max-height:205px;overflow:auto;background:#17181b;white-space:pre-wrap;overflow-wrap:anywhere}
.ps-console .reference .bar{padding-inline:14px}
.ps-console .reference .bar b{white-space:normal}
.ps-console .reference .bar code{color:#99e6cb}
.ps-console .reference .bar button{border-color:#555a61;color:#eef0f2;background:#393d42;padding:4px 9px}
.ps-console .reference .bar .insert-demo{background:#8de4c5;color:#142e25;border-color:transparent}
.ps-console .reference details{border-top:1px solid #36383c;margin-inline:14px}
.ps-console .reference details summary{list-style:none;cursor:pointer;display:grid;grid-template-columns:142px minmax(0,1fr);gap:8px;padding:9px 0;font-size:12px;user-select:text}
.ps-console .reference summary code{overflow-wrap:anywhere;color:#c5c8ce}
.ps-console .reference summary span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#b7bac5}
.ps-console .reference summary:hover code,.ps-console .reference summary code i{color:#8ce4c5}
.ps-console .reference .kindLine{display:flex;align-items:center;gap:10px;padding:7px 14px 0;color:#b9bdc2;font-size:12px}
.ps-console .reference .kindLine select{background:#24262a;border:1px solid #42474b;color:#f2f2f3;flex:1}
.ps-console .reference .tip{padding:10px 14px;color:#b8bcc3;font-size:12px}
.ps-console .reference details[open] summary span{white-space:normal;overflow-wrap:anywhere}
@media(max-width:675px){.ps-console .reference{grid-template-columns:1fr;height:auto}.ps-console .reference .column:first-child{height:163px}.ps-console .reference .column:last-child{height:370px}.ps-console .reference .bar{flex-wrap:wrap}.ps-console .reference details summary{grid-template-columns:1fr 1fr}}
`
export const operationBookMarkup = `
 <div class="reference" data-ui="reference" hidden>
   <div class="column">
    <input type="search" aria-label="搜索操作或参数" placeholder="搜索操作、滤镜或参数" data-ui="opSearch" spellcheck="false">
    <div class="index-list" data-ui="opList"></div>
   </div>
   <div class="column module">
    <div class="row bar"><b class="space" data-ui="opTitle"></b><button data-ui="append">追加示例</button><button class="insert-demo" data-ui="insert">试用示例</button></div>
    <div class="detail-list" data-ui="opDetail"></div>
   </div>
 </div>`
function el(tag, text) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  return node
}
export function setupOperationBook(ui, { tell, edit, insert, mode }) {
  let current, info
  function choose(op, requested) {
    const kinds = Object.entries(availableKinds(op) || {})
    const word = ui.opSearch.value.trim().toLowerCase()
    const matched =
      word &&
      (kinds.find(([k, label]) => k === word || label === word) ||
        kinds.find(([key, label]) => key.includes(word) || label.includes(word)))
    const kind =
      requested ||
      (matched
        ? matched[0]
        : kinds.length
          ? op === 'smartFilter' || op === 'pixelFilter'
            ? 'gaussian blur'
            : 'curves'
          : undefined)
    current = op
    info = op ? describeOperation(op, { canvasOnly: kind !== 'displace', full: true, kind, mode }) : null
    for (const item of ui.opList.querySelectorAll('button'))
      item.setAttribute('aria-pressed', String(item.dataset.op === op))
    ui.opDetail.replaceChildren()
    ui.opTitle.textContent = info?.title || '没有找到操作'
    ui.insert.disabled = ui.append.disabled = !info || !!info.requires
    if (!info) return
    if (kinds.length) {
      const label = el('label', '类型')
      label.className = 'kindLine'
      const select = el('select')
      select.setAttribute('aria-label', '操作类型')
      select.dataset.kind = op
      const pick = kind || info.example.find((e) => e.op === op)?.kind
      for (const [key, title] of kinds)
        select.append(new Option(title + '  ·  ' + key, key, false, key === pick))
      select.onchange = () => {
        choose(op, select.value)
        ui.opDetail.querySelector('select').focus()
      }
      label.append(select)
      ui.opDetail.append(label)
    }
    if (info.requires) {
      const hint = el('div', '此示例需要本地置换图。请在滤镜面板中选择图像，或通过 CLI 和 MCP 指定文件。')
      hint.className = 'tip'
      ui.opDetail.append(hint)
    }
    const header = el('div', info.op + '　·　' + info.example.length + ' 步　·　示例按 320 × 200 像素编排')
    header.className = 'tip'
    const demo = el('pre', '[\n' + info.example.map((o) => '  ' + JSON.stringify(o)).join(',\n') + '\n]')
    const help = el('div', '点击参数查看完整约束。星号标记必填项。')
    help.className = 'tip'
    ui.opDetail.append(header, demo, help)
    const order = info.params ? 'params' : info.settings ? 'settings' : ''
    const fields = Object.entries(info.fields).sort(([a], [b]) => Number(b === order) - Number(a === order))
    for (const [key, value] of fields) {
      const details = el('details'),
        toggle = el('summary'),
        label = el('code', key)
      if (info.required.includes(key)) label.append(el('i', ' *'))
      toggle.append(label, el('span', value))
      details.append(toggle)
      details.ontoggle = () => {
        if (details.open && !details.querySelector('pre'))
          details.append(
            el(
              'pre',
              JSON.stringify((key === order ? info[order] : null) || info.schema.properties[key], null, 2),
            ),
          )
      }
      ui.opDetail.append(details)
    }
    ui.opDetail.scrollTop = 0
  }
  function refresh(keep = false) {
    const results = searchOperations(ui.opSearch.value, true)
    const fragment = document.createDocumentFragment()
    let group
    for (const item of results) {
      if (group !== item.group) fragment.append(el('label', (group = item.group)))
      const b = el('button')
      b.title = item.title + ' · ' + item.op
      b.dataset.op = item.op
      b.append(el('span', item.title), el('code', item.op))
      b.onclick = () => choose(item.op)
      fragment.append(b)
    }
    ui.opList.replaceChildren(fragment)
    tell('当前画布可用的操作中匹配 ' + results.length + ' 项。文件读写类操作请用 CLI 或 MCP。')
    choose(keep && results.some((r) => r.op === current) ? current : results[0]?.op)
    if (keep) ui.opList.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
    else ui.opList.scrollTop = 0
  }
  ui.opSearch.oninput = () => refresh()
  function use(append) {
    try {
      const next = append ? appendOperations(JSON.parse(ui.source.value || '[]'), info.example) : info.example
      if (next.length > 64 || JSON.stringify(next, null, 2).length > 120000)
        throw Error('超出限制，请分批预览。')
      edit()
      insert(next, true)
      ui.run.click()
    } catch (error) {
      tell(error.message, 'bad')
    }
  }
  ui.append.onclick = () => use(true)
  ui.insert.onclick = () => use(false)
  return () => {
    refresh(true)
    ui.opSearch.focus()
    ui.opSearch.select()
  }
}
