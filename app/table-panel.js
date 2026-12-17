import { showDialog, field, toast } from './ui.js'
import { check, surface } from '../core/surface.js'
import { currentTable, tableInfo, readAct, writeAct, colorTable } from '../core/color-table.js'
import { displayCanvas } from '../core/color-view.js'
import { saveDocument } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'

export async function loadAct(item) {
  check([768, 772].includes(item?.size), '请选择 768 或 772 字节的 ACT 文件')
  return tableInfo(readAct(new Uint8Array(await item.arrayBuffer())))
}
function tween(a, b, t) {
  const v = (c, j) => parseInt(c.slice(j, j + 2), 16)
  return (
    '#' +
    [1, 3, 5]
      .map((k) =>
        Math.round(v(a, k) * (1 - t) + v(b, k) * t)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

export function tablePanel({ tab, apply, download }) {
  const d = tab.doc
  check(d.mode === 'Indexed', '请先使用「图像 → 模式 → 索引颜色」转换副本')
  const prior = tableInfo(currentTable(d))
  let { colors, transparent } = prior
  colors = colors.slice()
  const bytes = saveDocument(d)
  const values = originalPlane(bytes, scanPSD(bytes), 0)
  const count = new Uint32Array(256)
  for (const i of values) count[i]++
  let index = 0,
    start = 0
  const html = `<div class="tablePanel"><section>
    <div class="indexGrid" role="group" aria-label="颜色表"></div>
    <div class="modeDetails"><span data-count></span><span data-used></span></div>
    <div class="indexBars" aria-label="各色号的使用量"></div>
    <div class="modeDetails"><span class="note" data-percent></span><label><input type="checkbox" name="isolate">只看选中色号</label></div>
    <div class="note">单击预览取色。按住 Shift 选择一段并在两个端点间插值。</div>
  </section><section class="proofFields">
    <div class="proofImage"><canvas></canvas></div>
    <div class="tableSwatch">
      ${field('色值', 'swatch', colors[0], 'color')}
      ${field('RGB', 'hex', colors[0], 'text', 'pattern="#[a-fA-F0-9]{6}" maxlength="7"')}
    </div>
    <div class="modeDetails"><label><input type="checkbox" name="transparent">透明索引</label><button type="button" data-mix>插值</button><button type="button" data-reset>还原</button></div>
    <div class="modeDetails"><button type="button" data-load>载入 ACT…</button><button type="button" data-export>存储 ACT…</button><input hidden type="file" accept=".act"></div>
  </section></div>`
  showDialog(
    '颜色表',
    html,
    '应用颜色表',
    () => {
      check(tab.doc === d, '文档已切换')
      apply({ op: 'colorTable', palette: colors, transparent: transparent ?? -1 }, '修改颜色表', tab.selected)
    },
    (el) => {
      const f = el.elements,
        q = (s) => el.querySelector(s),
        grid = q('.indexGrid'),
        canvas = q('canvas')
      const scale = Math.min(1, 560 / d.width, 480 / d.height)
      const w = (canvas.width = Math.max(1, Math.round(d.width * scale))),
        h = (canvas.height = Math.max(1, Math.round(d.height * scale)))
      const small = surface(w, h),
        ctx = small.getContext('2d'),
        p = ctx.createImageData(w, h)
      const ids = new Uint8Array(w * h)
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          ids[y * w + x] =
            values[Math.floor(((y + 0.5) * d.height) / h) * d.width + Math.floor(((x + 0.5) * d.width) / w)]
      const update = () => {
        f.swatch.value = colors[index]
        f.hex.value = colors[index].toUpperCase()
        f.transparent.checked = index === transparent
        q('[data-mix]').disabled = Math.abs(index - start) < 2
        q('[data-count]').textContent = colors.length + ' 色 · #' + index
        q('[data-used]').textContent = count[index].toLocaleString() + ' 像素'
        const a = Math.min(index, start),
          b = Math.max(index, start)
        const inside = (k) => k >= a && k <= b
        let total = 0
        for (let i = a; i <= b; i++) total += count[i]
        q('[data-percent]').textContent =
          (start === index ? '当前色号' : '选中 ' + (b - a + 1) + ' 色') +
          ' · ' +
          ((100 * total) / values.length).toFixed(2) +
          '%'
        const bars = q('.indexBars')
        for (const [k, b] of [...grid.children].entries()) {
          const bar = bars.children[k]
          bar.style.backgroundColor = colors[k]
          bar.classList.toggle('here', inside(k))
          b.classList.toggle('selected', k === index)
          b.classList.toggle(
            'within',
            k !== index && k >= Math.min(index, start) && k <= Math.max(index, start),
          )
          b.classList.toggle('clearIndex', k === transparent)
          b.style.backgroundColor = colors[k]
          b.title = '#' + k + '　' + colors[k] + '　' + count[k] + ' 像素'
          bar.title = b.title
          b.setAttribute('aria-label', b.title)
          b.setAttribute('aria-pressed', String(index === k))
        }
        const table = colorTable(colors, transparent).palette
        for (let i = 0; i < ids.length; i++) {
          const k = ids[i],
            c = table[k]
          if (f.isolate.checked) {
            const v = inside(k) ? 255 : 36
            p.data[i * 4] = p.data[i * 4 + 1] = p.data[i * 4 + 2] = v
            p.data[i * 4 + 3] = 255
            continue
          }
          p.data[i * 4] = c.r
          p.data[i * 4 + 1] = c.g
          p.data[i * 4 + 2] = c.b
          p.data[i * 4 + 3] = k === transparent ? 0 : 255
        }
        ctx.putImageData(p, 0, 0)
        const output = canvas.getContext('2d')
        output.clearRect(0, 0, w, h)
        output.drawImage(displayCanvas(d, small), 0, 0)
      }
      function build() {
        grid.replaceChildren()
        const bars = q('.indexBars')
        bars.replaceChildren()
        const m = Math.max(...count),
          columns = colors.length <= 16 ? 4 : colors.length <= 64 ? 8 : 16
        const rows = Math.max(1, Math.ceil(colors.length / columns))
        grid.style.gridTemplateColumns = 'repeat(' + columns + ',minmax(0,1fr))'
        grid.style.gridTemplateRows = 'repeat(' + rows + ',minmax(0,1fr))'
        grid.style.aspectRatio = String(Math.min(3.5, columns / rows))
        for (const [k] of colors.entries()) {
          const bar = document.createElement('span')
          bar.style.height = Math.max(2, Math.round((100 * count[k]) / m)) + '%'
          bar.onclick = (e) => {
            if (!e.shiftKey) start = k
            index = k
            update()
          }
          bars.append(bar)
          const button = document.createElement('button')
          button.type = 'button'
          button.dataset.index = k
          button.onclick = (e) => {
            if (!e.shiftKey) start = k
            index = k
            update()
          }
          button.onkeydown = (e) => {
            const next = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -columns, ArrowDown: columns }[e.key]
            if (!next) return
            e.preventDefault()
            index = Math.max(0, Math.min(colors.length - 1, k + next))
            if (!e.shiftKey) start = index
            grid.children[index].focus()
            update()
          }
          grid.append(button)
        }
        update()
      }
      f.isolate.onchange = update
      f.swatch.oninput = () => {
        colors[index] = f.swatch.value
        update()
      }
      f.hex.oninput = () => {
        if (/^#[a-f0-9]{6}$/i.test(f.hex.value)) {
          colors[index] = f.hex.value.toLowerCase()
          update()
        }
      }
      f.transparent.onchange = () => {
        transparent = f.transparent.checked ? index : undefined
        update()
      }
      q('[data-mix]').onclick = () => {
        const a = Math.min(start, index),
          b = Math.max(start, index)
        for (let k = a + 1; k < b; k++) colors[k] = tween(colors[a], colors[b], (k - a) / (b - a))
        update()
      }
      q('[data-reset]').onclick = () => {
        colors = prior.colors.slice()
        transparent = prior.transparent
        index = start = 0
        q('#formerror').textContent = ''
        build()
      }
      const file = q('[type=file]')
      q('[data-load]').onclick = () => file.click()
      file.onchange = async () => {
        const item = file.files[0]
        file.value = ''
        if (!item) return
        try {
          const table = await loadAct(item)
          check(!count.slice(table.colors.length).some(Boolean), '新表无法覆盖图像中已使用的所有颜色索引')
          colors = table.colors
          transparent = table.transparent
          index = start = 0
          q('#formerror').textContent = ''
          build()
        } catch (e) {
          q('#formerror').textContent = e.message
        }
      }
      q('[data-export]').onclick = async () => {
        try {
          if (
            await download(
              tab.name.replace(/\.[^.]+$/, '') + '.act',
              writeAct(colorTable(colors, transparent)),
              'application/octet-stream',
            )
          )
            toast('已导出颜色表')
        } catch (e) {
          q('#formerror').textContent = e.message
        }
      }
      canvas.onclick = (e) => {
        const box = canvas.getBoundingClientRect()
        const s = Math.min(box.width / w, box.height / h)
        const x = Math.floor((e.clientX - box.left - box.width / 2) / s + w / 2),
          y = Math.floor((e.clientY - box.top - box.height / 2) / s + h / 2)
        if (x < 0 || y < 0 || x >= w || y >= h) return
        index = ids[y * w + x]
        if (!e.shiftKey) start = index
        update()
      }
      build()
    },
  )
}
