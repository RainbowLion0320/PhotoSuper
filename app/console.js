import { segmentation } from './subject-provider.js'
import { decodeEmbedded } from './smart-tools.js'
import { slicePreview } from '../core/slice-export.js'
import { visibleSlices } from '../core/slice-layout.js'
import { selectionOverlay } from '../core/selection-preview.js'
import { inspectDocument, renderDocument, typeNames } from '../core/document.js'
import { setupOperationBook, operationBookCSS, operationBookMarkup } from './operation-book.js'
import { trial } from './canvas-actions.js'

const css =
  operationBookCSS +
  `
dialog.ps-console{width:min(832px,calc(100vw - 40px));max-width:none;max-height:calc(100dvh - 42px);border:1px solid #47494d;border-radius:12px;background:#252629;color:#f2f3f4;box-shadow:0 24px 85px #0009;margin:auto;padding:0;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;overflow:auto;color-scheme:dark;user-select:none}
dialog.ps-console::backdrop{background:#08090c80}
.ps-console *{box-sizing:border-box}
.ps-console [hidden]{display:none!important}
.ps-console .row{display:flex;align-items:center;gap:10px;min-width:0;color:inherit;font:inherit}
.ps-console .space{flex:1;min-width:0}
.ps-console .cut{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.ps-console .muted{color:#aaaeb5;font-size:12px}
.ps-console .top{padding:14px 18px 13px;border-bottom:1px solid #414347;display:grid;grid-template-columns:1fr auto 1fr;align-items:center}
.ps-console strong{font-size:14px;font-weight:600}
.ps-console svg{display:block;flex:none}
.ps-console .tabs{display:flex;padding:3px;border-radius:8px;background:#191a1c;gap:3px}
.ps-console button,.ps-console select{display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap;cursor:pointer;border:1px solid transparent;outline-offset:2px;color:#e6e7ea;border-radius:6px;font:inherit;font-size:12px;line-height:1.35;min-height:27px;padding:4px 10px;background:transparent;margin:0;box-shadow:none;width:auto}
.ps-console select{color:#c5c9cd;appearance:auto;min-width:0;padding:3px 4px}
.ps-console button:focus-visible,.ps-console select:focus-visible{outline:2px solid #86e5c4}
.ps-console button:hover,.ps-console select:hover{background:#ffffff0e}
.ps-console .tabs button{padding:4px 20px;color:#b5b7bd}
.ps-console .tabs [aria-pressed=true]{color:#fff;background:#414347}
.ps-console .close{justify-self:end;padding:5px 7px;color:#bfc1c6}
.ps-console .main{padding:18px;display:grid;grid-template-columns:minmax(0,1.44fr) minmax(0,1fr);gap:18px;height:clamp(365px,54vh,462px)}
.ps-console .column{display:flex;flex-direction:column;min-height:0;min-width:0}
.ps-console .module{border:1px solid #414347;border-radius:8px;overflow:hidden;background:#1c1d20}
.ps-console .bar{padding:8px 9px 8px 13px;background:#2e3034;border-bottom:1px solid #3b3d41;gap:3px;min-height:44px}
.ps-console .bar button{padding:4px 7px;color:#c7cacf}
.ps-console .editor{flex:1;position:relative;min-height:0}
.ps-console .editor:focus-within{box-shadow:inset 0 0 0 1px #86e5c458}
.ps-console textarea,.ps-console pre{font:12px/21px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre;tab-size:2;letter-spacing:0;text-align:left;border:0;outline:none;margin:0;resize:none;user-select:text;-webkit-user-select:text;border-radius:0;box-shadow:none;background:none}
.ps-console .editor pre,.ps-console textarea{position:absolute;inset:0;width:100%;height:100%;padding:14px 14px 14px 48px}
.ps-console .editor pre{pointer-events:none;overflow:hidden;color:#dae0e6}
.ps-console textarea{color:transparent;-webkit-text-fill-color:transparent;caret-color:#fff;overflow:auto}
.ps-console textarea::selection{background:#6c95ca55}
.ps-console .editor .gutter{padding:14px 10px 14px 0;width:38px;text-align:right;color:#757a84;border-right:1px solid #ffffff0d;user-select:none;background:#1c1d20;z-index:1}
.ps-console .key{color:#91bdf1}
.ps-console .str{color:#94dfc5}
.ps-console .num{color:#f7c58c}
.ps-console .bottomnote{border-top:1px solid #35373b;padding:8px 13px}
.ps-console .preview{display:flex;align-items:center;justify-content:center;position:relative;background:#191a1c;height:49%;padding:11px;border:1px solid #414347;border-radius:8px;overflow:hidden}
.ps-console .preview canvas{display:block;width:auto;height:auto;max-width:100%;max-height:100%;object-fit:contain;background:repeating-conic-gradient(#494b50 0% 25%,#3c3e42 0% 50%) 0/14px 14px}
.ps-console .badge{position:absolute;left:9px;top:9px;border-radius:5px;background:#18191dd9;padding:3px 8px;font-size:11px}
.ps-console .layerbar{padding:11px 0 6px}
.ps-console .layerbar button{color:#b9bcc1}
.ps-console .layers{overflow:auto;min-height:0;flex:1}
.ps-console .layers button{display:flex;gap:8px;background:none;border-radius:5px;padding:6px 7px;line-height:18px;width:100%;text-align:left;justify-content:flex-start}
.ps-console .layers button:hover{background:#ffffff0c}
.ps-console .layers button.sel{background:#86e5c416}
.ps-console .layers .id{color:#86e5c4;font-family:ui-monospace,monospace;text-align:left;min-width:28px}
.ps-console .foot{border-top:1px solid #414347;min-height:66px;padding:13px 18px}
.ps-console .status{overflow-wrap:anywhere;max-height:54px;overflow:auto}
.ps-console .status.good{color:#86e5c4}
.ps-console .status.bad{color:#ffb1a4}
.ps-console .foot button{padding:7px 15px;font-size:13px;background:#36383c;border-color:#4c4e53}
.ps-console .foot button:hover{filter:brightness(1.1)}
.ps-console .foot .primary{background:#86e5c4;color:#142e25;border-color:transparent;font-weight:550}
.ps-console button:disabled{opacity:.4;cursor:default}
.ps-console .guide{padding:18px;display:grid;gap:14px}
.ps-console .guide pre{padding:12px 14px;white-space:pre-wrap;overflow-wrap:anywhere;color:#b8e7d9}
.ps-console .guide .muted{line-height:1.7}
@media(max-width:675px){
 .ps-console .main{grid-template-columns:1fr;height:auto}
 .ps-console .column{height:315px}
 .ps-console .tabs button{padding:4px 9px}
 .ps-console .top{grid-template-columns:1fr auto auto;gap:6px}
 .ps-console .foot{flex-wrap:wrap}
 .ps-console .status{min-width:100%}
}
`

const markup = `
 <div class="top">
  <div class="row"><svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="#86e5c4" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="m3 5 5 5-5 5m7 0h7"/></svg><strong>AI 控制台</strong></div>
  <div class="tabs"><button data-ui="edit" aria-pressed="true">画布操作</button><button data-ui="book" aria-pressed="false">操作查询</button><button data-ui="guide" aria-pressed="false">CLI 与 MCP</button></div>
  <button class="close" aria-label="关闭" data-ui="close"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><path d="m3 3 10 10m0-10L3 13"/></svg></button>
 </div>
 <div class="main" data-ui="panel">
  <div class="column module">
    <div class="bar row"><b class="space">JSON 操作</b>
      <select data-ui="samples" aria-label="插入示例"><option value="">示例</option><option value="set">修改透明度</option><option value="text">新建文字</option><option value="ellipse">绘制圆形</option><option value="filter">灰度副本</option><option value="retouch">独立修图层</option><option value="repair">内容识别填充</option><option value="scale">内容识别缩放</option><option value="ramp">渐变填充图层</option><option value="brush">压感笔迹</option><option value="smart">智能滤镜</option><option value="nested">替换嵌入文字</option></select>
      <button data-ui="format">格式化</button><button data-ui="copy">复制</button></div>
    <div class="editor"><pre class="gutter" data-ui="lines" aria-hidden="true"></pre><pre data-ui="syntax" aria-hidden="true"></pre>
      <textarea aria-label="JSON 操作" data-ui="source" maxlength="120000" autocomplete="off" spellcheck="false" autocorrect="off" autocapitalize="off" wrap="off"></textarea></div>
    <div class="bottomnote muted row"><span class="space">仅处理当前文档</span><button data-ui="saveAction">存为动作</button><button data-ui="restore" hidden>还原输入</button>⌘ ↵ 预览</div>
  </div>
  <div class="column">
    <div class="preview"><canvas data-ui="preview"></canvas><span class="badge" data-ui="badge">当前画布</span></div>
    <div class="row layerbar"><span class="space cut" data-ui="name"></span><button data-ui="context">复制图层 JSON</button></div>
    <div class="layers" data-ui="layers"></div>
  </div>
 </div>
 ${operationBookMarkup}
 <div class="guide" data-ui="instructions" hidden>
  <div class="muted">将 PSD 副本放入项目下的 artwork 文件夹。在 PhotoSuper 源码目录安装依赖后运行以下命令。命令行读取磁盘文件，不会同步未保存的画布。</div>
  <div class="module"><div class="bar row"><b class="space">CLI · 检查图层与导出预览</b><button data-ui="copyCli">复制命令</button></div><pre data-ui="cli"></pre></div>
  <div class="module"><div class="bar row"><b class="space">MCP · 连接 Codex</b><button data-ui="copyMcp">复制命令</button></div><pre data-ui="mcp"></pre></div>
  <div class="muted">只向 AI 开放存放可信副本的目录。使用 photosuper_operations 查询指令与示例，photosuper_inspect 读取图层，photosuper_render 查看预览，photosuper_apply 编辑副本，photosuper_new 新建 PSD，photosuper_brushes 试画笔刷，photosuper_patterns 查询或导出图案，photosuper_filters 查询滤镜选项，photosuper_extract 提取智能对象，photosuper_export 批量导出到 ZIP。修改前可设置 dryRun 为 true 试运行。</div>
 </div>
 <div class="foot row"><span class="status muted space" data-ui="status" role="status"></span><button data-ui="run">预览</button><button data-ui="apply" class="primary" disabled>应用到画布</button></div>`

function highlight(ui) {
  const raw = ui.source.value
  const fragment = document.createDocumentFragment()
  let start = 0
  for (const token of raw.matchAll(
    /"(?:\\.|[^"\\\n])*"|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|\b(?:true|false|null)\b/gi,
  )) {
    const text = token[0],
      end = token.index + text.length
    fragment.append(raw.slice(start, token.index))
    const item = document.createElement('span')
    item.className = text[0] === '"' ? (/^\s*:/.test(raw.slice(end)) ? 'key' : 'str') : 'num'
    item.textContent = text
    fragment.append(item)
    start = end
  }
  fragment.append(raw.slice(start) + '\n')
  ui.syntax.replaceChildren(fragment)
  ui.lines.textContent =
    raw
      .split('\n')
      .map((_, i) => i + 1)
      .join('\n') + '\n'
  ui.source.onscroll()
}

export function showConsole({ doc, name, selected, apply, saveAction }) {
  const dialog = document.createElement('dialog')
  dialog.className = 'ps-console'
  dialog.setAttribute('aria-label', 'AI 控制台')
  dialog.innerHTML = '<style>' + css + '</style>' + markup
  const ui = Object.fromEntries(Array.from(dialog.querySelectorAll('[data-ui]'), (el) => [el.dataset.ui, el]))
  const { source, preview } = ui
  const info = inspectDocument(doc)
  const id = selected ?? info.layers[0]?.id
  const size = Math.max(1, Math.round(Math.min(doc.width, doc.height) * 0.28))
  const textSize = Math.max(1, Math.round(size * 0.3))
  const example = {
    scale: [
      {
        op: 'contentScale',
        id,
        scope: 'layer',
        width: Math.max(1, Math.round(doc.width * 0.8)),
        amount: 1,
        skin: true,
        output: 'new',
        name: '调整画幅',
      },
    ],
    ramp: [
      {
        op: 'gradientLayer',
        name: '靛蓝 · 柔光',
        gradientPreset: 6,
        line: [0, 0, doc.width, doc.height],
        opacity: 0.58,
        blendMode: 'soft light',
      },
    ],
    repair: [
      {
        op: 'repair',
        id,
        action: 'fill',
        sample: 'all',
        output: doc.fixedChannels ? 'current' : 'new',
        ...(!doc.selection
          ? {
              selection: {
                x: Math.round((doc.width - size) / 2),
                y: Math.round((doc.height - size) / 2),
                width: size,
                height: size,
              },
            }
          : {}),
      },
    ],
    retouch: [
      { op: 'layer', name: '局部提亮' },
      {
        op: 'retouch',
        kind: 'dodge',
        id: '$1',
        sample: 'below',
        range: 'midtones',
        strength: 0.56,
        protectTones: true,
        points: [
          [Math.floor(doc.width * 0.56), Math.floor(doc.height * 0.43)],
          [Math.floor(doc.width * 0.74), Math.floor(doc.height * 0.32)],
        ],
        size: Math.min(850, size),
        brush: { hardness: 0.15, opacity: 0.8 },
      },
    ],
    brush: [
      { op: 'layer', name: '压感笔迹' },
      {
        op: 'stroke',
        id: '$1',
        size: Math.min(128, Math.round(size * 0.35) + 1),
        color: '#ffb76a',
        brushPreset: 5,
        brush: { pressureSize: true, smoothing: 0.12, opacity: 0.9 },
        points: [
          [0.15, 0.75, 0.08],
          [0.4, 0.65, 1],
          [0.6, 0.7, 0.7],
          [0.85, 0.63, 0.1],
        ].map(([x, y, p]) => [Math.round(doc.width * x), Math.round(doc.height * y), p]),
      },
    ],
    set: [{ op: 'set', id, opacity: 0.75 }],
    text: [
      {
        op: 'text',
        text: 'PhotoSuper',
        x: Math.round(size * 0.24),
        y: Math.round(size * 0.62),
        size: textSize,
        color: '#86e5c4',
      },
    ],
    ellipse: [
      {
        op: 'ellipse',
        x: Math.round((doc.width - size) / 2),
        y: Math.round((doc.height - size) / 2),
        width: size,
        height: size,
        color: '#86e5c4',
      },
    ],
    smart: [
      { op: 'convertSmart', id },
      { op: 'smartFilter', id: '$1', kind: 'gaussian blur', params: { radius: 3.5 } },
      {
        op: 'smartFilter',
        id: '$1',
        kind: 'camera raw',
        params: { exposure: 0.35, shadows: 10 },
        opacity: 0.8,
      },
    ],
    nested: [
      {
        op: 'editContents',
        id,
        scope: 'instance',
        ops: [{ op: 'replaceText', find: 'SUMMIT', replacement: 'CORTINA' }],
      },
    ],
    filter: [
      { op: 'duplicate', id },
      { op: 'filter', id: '$1', filter: 'grayscale' },
    ],
  }
  let ready = null
  const tell = (text, tone = '') => {
    ui.status.textContent = text
    ui.status.className = 'status muted space ' + tone
  }
  const initial = () => {
    if (!info.compatibility.editable) tell(info.compatibility.warnings[0] || '本文档为只读。', 'bad')
    else if (ready) tell(ready.length + ' 步操作已预览，应用后可一次撤销。', 'good')
    else tell('先预览改动，再应用到当前画布。')
  }

  async function copy(text, button) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error()
      await navigator.clipboard.writeText(text)
    } catch {
      // Local file views may not expose navigator.clipboard.
      const input = document.createElement('textarea')
      Object.assign(input.style, { position: 'fixed', left: '-9999px' })
      input.value = text
      dialog.append(input)
      input.select()
      let copied = false
      try {
        copied = document.execCommand('copy')
      } catch {
        /* See fallback message below. */
      }
      input.remove()
      button.focus()
      if (!copied) return tell('无法访问剪贴板，请选中文本后使用 ⌘ C。', 'bad')
    }
    const label = button.textContent
    if (label !== '已复制' && !button.children.length) {
      button.textContent = '已复制'
      setTimeout(() => {
        button.textContent = label
      }, 1300)
    } else {
      tell('已复制图层 ID。', 'good')
      setTimeout(initial, 1300)
    }
  }
  function showLayers(layers, depth = 0) {
    for (const layer of layers) {
      const row = document.createElement('button')
      row.style.paddingLeft = 7 + depth * 13 + 'px'
      if (layer.id === id) row.className = 'sel'
      row.title = '复制图层 ID · ' + layer.name
      for (const [style, text] of [
        ['id', '#' + layer.id],
        ['cut space', layer.name],
        ['cut muted', layer.visible ? typeNames[layer.type] : '已隐藏'],
      ]) {
        const span = document.createElement('span')
        span.className = style
        span.textContent = text
        row.append(span)
      }
      row.onclick = () => copy(String(layer.id), row)
      ui.layers.append(row)
      if (layer.children) showLayers(layer.children, depth + 1)
    }
  }
  function draw(d, slices = false) {
    const rendered = slices && visibleSlices(d).length ? slicePreview(d) : renderDocument(d)
    if (d.selection)
      rendered.getContext('2d').drawImage(selectionOverlay(d, d.selection, { opacity: 0.42 }), 0, 0)
    const ratio = Math.min(1, 700 / d.width, 500 / d.height)
    preview.width = Math.max(1, Math.round(d.width * ratio))
    preview.height = Math.max(1, Math.round(d.height * ratio))
    const ctx = preview.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(rendered, 0, 0, preview.width, preview.height)
    rendered.width = rendered.height = 1
  }

  const file = (name || 'artwork.psd')
    .split(/[/\\]/)
    .pop()
    .replace(/[\x00-\x1f\x7f]/g, '_')
    .replaceAll("'", "'\\''")
  const local = './artwork/' + (/\.(ps[bd]|psdt|pdd|png|jpe?g|webp)$/i.test(file) ? file : 'artwork.psd')
  ui.cli.textContent =
    "node cli/index.js inspect '" +
    local +
    "'\nnode cli/index.js render '" +
    local +
    "' -o ./artwork/preview.png --max-size 1200"
  ui.mcp.textContent =
    'mkdir -p ./artwork\ncodex mcp add photosuper -- "$(node -p process.execPath)" "$PWD/cli/index.js" mcp --root "$PWD/artwork"'
  ui.name.textContent = name || '当前文档'
  ui.name.title = ui.name.textContent + ' · ' + doc.width + ' × ' + doc.height + ' px'
  ui.copyCli.onclick = () => copy(ui.cli.textContent, ui.copyCli)
  ui.copyMcp.onclick = () => copy(ui.mcp.textContent, ui.copyMcp)
  ui.copy.onclick = () => copy(source.value, ui.copy)
  ui.saveAction.hidden = !saveAction
  ui.saveAction.onclick = () => {
    try {
      const name = window.prompt('动作名称', '画布操作')
      if (!name?.trim()) return
      saveAction(JSON.parse(source.value), name.trim())
      dialog.close()
    } catch (e) {
      tell(e.message, 'bad')
    }
  }
  ui.context.onclick = () => copy(JSON.stringify(info, null, 2), ui.context)
  showLayers(info.layers)
  const openBook = setupOperationBook(ui, { tell, mode: doc.mode, edit: () => tab('edit'), insert })
  function tab(id) {
    for (const name of ['edit', 'guide', 'book']) ui[name].setAttribute('aria-pressed', String(name === id))
    ui.panel.hidden = ui.run.hidden = ui.apply.hidden = id !== 'edit'
    ui.instructions.hidden = id !== 'guide'
    ui.reference.hidden = id !== 'book'
    if (id === 'guide') tell('命令仅供复制。控制台不会运行终端命令。')
    else if (id === 'book') openBook()
    else initial()
  }
  for (const name of ['edit', 'guide', 'book']) ui[name].onclick = () => tab(name)
  ui.close.onclick = () => dialog.close()
  source.onscroll = () => {
    ui.syntax.scrollTop = ui.lines.scrollTop = source.scrollTop
    ui.syntax.scrollLeft = source.scrollLeft
  }
  source.oninput = () => {
    if (ready) {
      ui.badge.textContent = '上次预览'
      ready = null
    }
    ui.apply.disabled = true
    highlight(ui)
    initial()
  }
  let previousInput = ''
  ui.restore.onclick = () => {
    source.value = previousInput
    ui.restore.hidden = true
    source.oninput()
    source.focus()
  }
  function insert(ops, preserve = false) {
    if (preserve) {
      previousInput = source.value
      ui.restore.hidden = false
    }
    source.value = JSON.stringify(ops, null, 2)
    source.scrollTop = source.scrollLeft = 0
    source.oninput()
  }
  ui.samples.onchange = () => {
    const sample = example[ui.samples.value]
    ui.samples.value = ''
    if (sample) insert(sample)
  }
  ui.format.onclick = () => {
    try {
      insert(JSON.parse(source.value))
    } catch (error) {
      tell('JSON 格式错误 · ' + error.message, 'bad')
    }
  }
  ui.run.disabled = !info.compatibility.editable
  ui.run.onclick = async () => {
    const value = source.value
    ui.run.disabled = ui.apply.disabled = true
    ready = null
    tell('正在生成预览…')
    try {
      const result = await trial(value, doc, { decodeEmbedded, segment: segmentation })
      if (!dialog.open || source.value !== value) return
      draw(
        result.doc,
        result.commands.some((o) => o.op === 'slice'),
      )
      ready = result.commands
      ui.badge.textContent = '操作预览'
      ui.apply.disabled = false
      initial()
    } catch (error) {
      ready = null
      ui.apply.disabled = true
      if (dialog.open && source.value === value) tell(error.message, 'bad')
    } finally {
      ui.run.disabled = !info.compatibility.editable
    }
  }
  ui.apply.onclick = () => {
    if (!ready) return
    try {
      apply(ready)
      dialog.close()
    } catch (error) {
      tell(error.message, 'bad')
    }
  }
  dialog.addEventListener('paste', (event) => event.stopPropagation())
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation()
    if (event.isComposing || event.target !== source) return
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      ui.run.click()
    }
  })
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.body.append(dialog)
  dialog.showModal()
  insert(example.set)
  try {
    draw(doc)
  } catch (error) {
    tell(error.message, 'bad')
  }
  ui.layers.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
  source.focus()
  source.setSelectionRange(0, 0)
  return dialog
}
