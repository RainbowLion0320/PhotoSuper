import { $, choose, escape, showDialog, toast } from './ui.js'
import { plateIndex, componentIndex } from './channels.js'
import { copyClip, pixelClip, clipImage } from '../core/clipboard.js'
import { createDocument, applyOperation } from '../core/document.js'
import { maskCanvas } from '../core/selection-mask.js'
import { selectionFromPlane } from '../core/selection-shape.js'
import { boardOf } from '../core/artboards.js'
import { decodeImage } from './demo.js'
import { isPng } from '../core/png-pixels.js'
import { pngCanvas, pngSettings, inheritPng, clipboardPng } from '../core/png-input.js'
import { isJpeg, jpegCanvas } from '../core/jpeg-input.js'
import { check } from '../core/surface.js'

const supported = /^image\/(png|jpeg|webp|gif|bmp)$/i
const labels = {
  center: '粘贴',
  inPlace: '原位粘贴',
  inside: '贴入',
  outside: '贴入外部',
  pixels: '粘贴为像素',
  new: '从剪贴板新建文档',
}
const description = (c) => (c.layers ? c.layers.length + ' 个图层' : c.pixels.scalars ? '单色通道' : '像素')
const dimensions = (c) => c.box.width + ' × ' + c.box.height
function png(canvas) {
  return new Promise((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(Error('无法创建剪贴板图片'))), 'image/png'),
  )
}
function samePixels(a, b) {
  if (a.width !== b.width || a.height !== b.height) return false
  const n = Math.max(1, Math.floor(131072 / a.width))
  for (let y = 0; y < a.height; y += n) {
    const row = (c) =>
      new Uint32Array(c.getContext('2d').getImageData(0, y, c.width, Math.min(n, c.height - y)).data.buffer)
    const x = row(a),
      z = row(b)
    for (let i = 0; i < x.length; i++) if (x[i] !== z[i]) return false
  }
  return true
}
function weight(c) {
  let bytes = c.src?.original?.length || 0
  const count = (l) => {
    for (const a of [l.canvas, l.mask?.canvas, l.realMask?.canvas, l.filterInput?.canvas]) {
      if (a) bytes += a.width * a.height * (c.depth > 8 ? 4 + c.depth / 2 : 4)
    }
    l.children?.forEach(count)
  }
  if (c.layers) c.layers.forEach(count)
  else count(c.pixels)
  return bytes
}
export function clipboardTools({ tab, page, apply, newTab, safe, desktop }) {
  const recent = []
  let writing,
    reading,
    localOnly = false,
    lastPNG
  const remember = (clip) => {
    recent.unshift(clip)
    let bytes = 0
    for (const [i, c] of recent.entries()) {
      bytes += weight(c)
      if (i > 0 && (bytes > 256 * 1024 * 1024 || i >= 8)) {
        recent.splice(i)
        break
      }
    }
  }
  const target = (t) => {
    if (t.quickMask) return { target: 'quick' }
    if (page() === 'channels' && t.channel) {
      if (componentIndex(t) >= 0) return { target: 'component', index: componentIndex(t), id: t.id }
      const index = plateIndex(t)
      check(index >= 0, '请先切回合成通道或选择 Alpha 通道')
      return { target: 'channel', index, id: t.id }
    }
    if (t.filterMaskId === t.id) return { target: 'filterMask', id: t.id }
    if (t.maskId === t.id) return { target: 'mask', id: t.id }
    return { target: 'pixels' }
  }
  async function publish(clip) {
    const canvas = clipImage(clip).canvas
    const data = clipboardPng(canvas) || png(canvas)
    if (desktop?.copyImage) await desktop.copyImage(data)
    else if (navigator.clipboard?.write && window.ClipboardItem) {
      const item = new ClipboardItem({ 'image/png': data })
      await navigator.clipboard.write([item])
      if (clip === recent[0]) lastPNG = canvas
    } else {
      await data
      throw Error('当前浏览器只支持内部剪贴板')
    }
  }
  async function copy(action) {
    const t = tab(),
      cut = action === 'cut',
      merged = action === 'merged'
    const dest = merged ? { merged: true } : target(t)
    if (!merged && dest.target === 'pixels') dest.ids = t.selected.slice()
    const receipt = {}
    if (dest.target === 'quick') {
      const d = t.doc,
        selection = d.selection
      check(selection, '快速蒙版为空')
      receipt.clip = pixelClip(
        { canvas: maskCanvas(selection), left: selection.x, top: selection.y },
        8,
        '快速蒙版',
      )
      if (cut) apply({ op: 'select', kind: 'none' }, '剪切快速蒙版')
    } else if (cut) apply({ op: 'cut', ...dest, receipt }, '剪切')
    const clip = receipt.clip || copyClip(t.doc, dest)
    remember(clip)
    localOnly = true
    lastPNG = undefined
    const previous = writing
    const job = (writing =
      desktop && previous ? previous.catch(() => {}).then(() => publish(clip)) : publish(clip))
    try {
      await job
      if (writing !== job) return
      localOnly = false
      toast((cut ? '已剪切' : '已拷贝') + ' · ' + description(clip) + ' · ' + dimensions(clip))
    } catch {
      if (writing === job) toast('已保存在应用内 · 系统剪贴板未写入')
    } finally {
      if (writing === job) writing = null
    }
  }
  async function external(data) {
    check(data.size <= 192 * 1024 * 1024, '剪贴板图像过大')
    const url = URL.createObjectURL(data)
    try {
      const bytes = data.type === 'image/png' ? new Uint8Array(await data.arrayBuffer()) : null
      const canvas = isPng(bytes) ? pngCanvas(bytes) : isJpeg(bytes) ? jpegCanvas(bytes) : await decodeImage(url)
      if (!desktop && lastPNG && recent.length && samePixels(canvas, lastPNG)) return recent[0]
      return pixelClip({ canvas, left: 0, top: 0 }, pngSettings(canvas)?.depth)
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  async function read() {
    if (writing && recent.length) return recent[0]
    if (localOnly && recent.length && !desktop?.tracksClipboard) return recent[0]
    if (desktop?.pasteImage) {
      const value = await desktop.pasteImage()
      if (value === 'internal') return recent[0]
      if (value === 'empty') return null
      return external(value)
    }
    if (navigator.clipboard?.read) {
      let entries
      try {
        entries = await navigator.clipboard.read()
      } catch {
        if (recent.length) return recent[0]
        throw Error('浏览器无法读取剪贴板，请按 ⌘V 或 Ctrl V 粘贴图片')
      }
      for (const entry of entries) {
        const type = entry.types.find((t) => supported.test(t))
        if (type) return external(await entry.getType(type))
      }
      return null
    }
    return recent[0]
  }
  function use(clip, mode) {
    check(clip, '剪贴板没有可用图像')
    const t = tab()
    if (mode === 'new') {
      const c = clip.src
      const d = createDocument(clip.box.width, clip.box.height, null, {
        mode: ['Grayscale', 'CMYK', 'Lab'].includes(c?.mode) ? c.mode : 'RGB',
        depth: [16, 32].includes(clip.depth) ? clip.depth : 8,
        psb: c?.psb,
        resolution: c?.resolution || 72,
      })
      if (clip.pixels) inheritPng(d, clip.pixels.canvas)
      d.layers = []
      const id = applyOperation(d, { op: 'paste', clip, x: 0, y: 0 })
      newTab(d, '剪贴板' + (d.psb ? '.psb' : '.psd'), id, labels.new, true)
      return
    }
    const dest = target(t)
    if (dest.target === 'quick') {
      const d = t.doc
      const temp = createDocument(d.width, d.height, null)
      const id = temp.layers[0].id
      if (d.selection) temp.selection = d.selection
      applyOperation(temp, { op: 'maskFromSelection', id, invert: !d.selection })
      applyOperation(temp, {
        op: 'paste',
        id,
        clip,
        target: 'mask',
        mode: mode === 'inPlace' ? mode : 'center',
      })
      const m = temp.layers[0].mask.canvas
      const a = m.getContext('2d').getImageData(0, 0, d.width, d.height).data
      const values = new Uint8ClampedArray(d.width * d.height)
      for (let i = 0; i < values.length; i++) values[i] = a[i * 4]
      apply(
        { op: 'select', kind: 'coverage', coverage: selectionFromPlane(d, values, 255), allowEmpty: true },
        '粘贴快速蒙版',
      )
      return
    }
    const b = boardOf(t.doc, t.id)?.artboard?.rect
    const bounds = b ? { x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top } : undefined
    const receipt = {}
    const op = {
      op: 'paste',
      clip,
      mode: mode === 'pixels' ? 'center' : mode,
      asPixels: mode === 'pixels',
      ...dest,
      above: t.id,
      bounds,
      receipt,
    }
    apply(op, labels[mode])
  }
  async function paste(mode, file) {
    check(!reading, '正在读取图像')
    reading = true
    const t = tab(),
      d = t.doc,
      id = t.id,
      where = page(),
      mask = t.maskId,
      filter = t.filterMaskId,
      quick = t.quickMask,
      channel = t.channel
    try {
      const clip = file ? await external(file) : writing && recent.length ? recent[0] : await read()
      check(
        t === tab() &&
          d === t.doc &&
          t.id === id &&
          where === page() &&
          mask === t.maskId &&
          filter === t.filterMaskId &&
          quick === t.quickMask &&
          channel === t.channel &&
          !document.querySelector('dialog[open]'),
        '粘贴目标已切换，请重新粘贴',
      )
      use(clip, mode)
    } finally {
      reading = false
    }
  }
  function history() {
    check(recent.length, '还没有内部拷贝记录')
    const choices = { ...labels }
    if (!tab().selection) {
      delete choices.inside
      delete choices.outside
    }
    showDialog(
      '剪贴板历史',
      `<section class="clipList">${recent
        .map(
          (
            c,
            i,
          ) => `<label title="${escape(c.name)}"><input type="radio" name="entry" value="${i}" ${i === 0 ? 'checked' : ''}>
      <canvas class="checked" width="192" height="96"></canvas><span><b>${escape(c.name)}</b><small>${description(c)} · ${dimensions(c)}</small></span></label>`,
        )
        .join('')}</section>` +
        choose('操作', 'method', choices, 'center') +
        '<div class="clipNote">仅保存在本次编辑中<button type="button" data-clear>清空记录</button></div>',
      '确定',
      (v) => use(recent[+v.entry], v.method),
      (f) => {
        f.querySelector('[data-clear]').onclick = () => {
          recent.length = 0
          lastPNG = null
          localOnly = false
          f.closest('dialog').close()
          toast('已清空内部拷贝记录')
        }
        f.querySelectorAll('canvas').forEach((node, i) => {
          try {
            const c = clipImage(recent[i]).canvas
            const s = Math.min(node.width / c.width, node.height / c.height)
            node
              .getContext('2d')
              .drawImage(
                c,
                (node.width - s * c.width) / 2,
                (node.height - s * c.height) / 2,
                s * c.width,
                s * c.height,
              )
          } catch {
            node.hidden = true
          }
        })
      },
    )
  }
  function command(k) {
    if (['cut', 'copy', 'merged'].includes(k)) return copy(k)
    if (k === 'history') return history()
    return paste(k)
  }
  function keyboard(e) {
    if (!(e.metaKey || e.ctrlKey) || e.target.isContentEditable) return false
    if (e.code === 'KeyC' && !e.altKey) safe(() => copy(e.shiftKey ? 'merged' : 'copy'))
    else if (e.code === 'KeyX' && !e.shiftKey && !e.altKey) safe(() => copy('cut'))
    else if (e.code === 'KeyV') {
      if (e.shiftKey) safe(() => paste(e.altKey ? 'inside' : 'inPlace'))
      else if (e.altKey) safe(history)
      else if (desktop || localOnly || writing) safe(() => paste('center'))
      else return false // Let the trusted paste event deliver the browser's image.
    } else return false
    return true
  }
  const editing = (e) =>
    e.target.isContentEditable ||
    e.target.closest?.('input,textarea,select') ||
    document.querySelector('dialog[open]')
  document.addEventListener('paste', (e) => {
    if (editing(e) || !tab() || !e.clipboardData) return
    const file =
      Array.from(e.clipboardData.files).find((f) => supported.test(f.type)) ||
      Array.from(e.clipboardData.items)
        .find((i) => supported.test(i.type))
        ?.getAsFile()
    if (!file) return
    e.preventDefault()
    safe(() => paste('center', file))
  })
  for (const k of ['cut', 'copy'])
    document.addEventListener(k, (e) => {
      if (editing(e) || !tab() || !window.getSelection().isCollapsed) return
      e.preventDefault()
      safe(() => copy(k))
    })
  return { keyboard, command, current: () => recent[0] }
}
