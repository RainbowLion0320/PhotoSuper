import { check, surface } from './surface.js'
import { renderDocument } from './compositor.js'
import { sliceBackground, findSlice } from './slices.js'
import { automatic, visibleSlices, readingOrder, sliceRect, clipped, userSlices } from './slice-layout.js'

export function outputSlices(d, params = {}) {
  const { includeAuto = false, html = false, sliceIds } = params
  let list = visibleSlices(d, includeAuto || html || !!sliceIds)
  if (sliceIds) {
    const selected = new Set(sliceIds)
    list = list.filter((s) => selected.has(s.id))
    check(selected.size === list.length, '未找到某个切片，或切片在画布外')
  }
  return list
    .sort(readingOrder)
    .map((s) => ({ ...s, name: s.name || d.slices[0].groupName || 'Slice' }))
    .filter((s) => html || s.type === 'image')
}
export function sliceRegion(d, s) {
  const bounds = clipped(s.bounds, d)
  check(bounds, '所选切片在画布外')
  return sliceRect(bounds)
}
export function renderSlice(d, id, merged) {
  const s = findSlice(d, id),
    { x, y, width, height } = sliceRegion(d, s)
  const c = surface(width, height),
    g = c.getContext('2d'),
    bg = sliceBackground(s)
  if (bg !== 'none') {
    g.fillStyle = bg === 'matte' ? '#ffffff' : bg
    g.fillRect(0, 0, width, height)
  }
  if (s.type !== 'noImage') g.drawImage(merged || renderDocument(d), x, y, width, height, 0, 0, width, height)
  return c
}
export function slicePreview(d) {
  const c = renderDocument(d),
    g = c.getContext('2d'),
    list = visibleSlices(d).sort(readingOrder)
  check(list.length, '请先建立切片')
  const z = Math.max(0.5, Math.max(d.width, d.height) / 1440)
  g.font = 'bold ' + Math.round(z * 11) + 'px sans-serif'
  g.lineWidth = z
  for (const [i, s] of list.entries()) {
    const { x, y, width, height } = sliceRegion(d, s),
      label = String(i + 1).padStart(2, '0')
    g.strokeStyle = automatic(s) ? '#d6dbe3' : '#6eb7ff'
    g.setLineDash(automatic(s) ? [z * 4, z * 2] : [])
    g.strokeRect(x + z / 2, y + z / 2, width - z, height - z)
    g.fillStyle = automatic(s) ? '#434750' : '#125ab0'
    g.fillRect(x, y, Math.max(23 * z, g.measureText(label).width + 7 * z), 17 * z)
    g.fillStyle = '#fff'
    g.fillText(label, x + 4 * z, y + 12 * z)
  }
  return c
}
function escape(t) {
  return String(t || '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  )
}
function markup(s) {
  const text = escape(s.cellText)
  if (!s.cellTextIsHTML) return text
  // Even if a PSD calls the cell "HTML", never copy code, event handlers,
  // authored CSS, embedded media or arbitrary markup into the page.
  return text.replace(
    /&lt;(\/?)(b|i|u|em|strong|small|code|sup|sub|br|s|p)\s*\/?&gt;/gi,
    (_, slash, key) => '<' + slash + key.toLowerCase() + '>',
  )
}
function href(raw) {
  const value = String(raw || '').trim()
  if (!value || /[\u0000-\u001f\u007f\\]/.test(value)) return ''
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value)
      return url.hostname && !url.username && !url.password ? url.href : ''
    } catch {
      return ''
    }
  }
  if (/^mailto:[a-z0-9._+-]+@[a-z0-9.-]+$/i.test(value) || /^#[\w-]+$/.test(value)) return value
  if (/^[a-zA-Z0-9_-][\w./-]*\.html?(?:#[\w-]+)?$/i.test(value) && !value.includes('..')) return value
  return ''
}
const align = (key, vertical = false) => {
  const options = vertical
    ? { middle: 'center', bottom: 'flex-end', baseline: 'baseline' }
    : { center: 'center', right: 'flex-end' }
  return Object.hasOwn(options, key) ? options[key] : 'flex-start'
}
export function slicePage(d, items, files) {
  const order = new Map(userSlices(d).map((s, i) => [s.id, i + 1]))
  const names = new Map(files.map((f) => [f.id, f.name]))
  const percentage = (x) => Number((x * 100).toFixed(7)) + '%'
  const list = items
    .map((s) => {
      const b = sliceRegion(d, s),
        name = names.get(s.id)
      const url = href(s.url)
      const target = /^[_a-zA-Z][_\da-zA-Z.-]{0,95}$/.test(s.target || '') ? s.target : '_self'
      const bg = sliceBackground(s)
      const style =
        'left:' +
        percentage(b.x / d.width) +
        ';top:' +
        percentage(b.y / d.height) +
        ';width:' +
        percentage(b.width / d.width) +
        ';height:' +
        percentage(b.height / d.height) +
        ';z-index:' +
        (order.get(s.id) || 0) +
        ';background:' +
        (bg === 'matte' ? 'white' : bg === 'none' ? 'transparent' : bg) +
        ';align-items:' +
        align(s.verticalAlignment, true) +
        ';justify-content:' +
        align(s.horizontalAlignment)
      const content = name
        ? `<img src="${escape(encodeURIComponent(name))}" alt="${escape(s.altTag)}" width="${b.width}" height="${b.height}">`
        : `<span>${markup(s)}</span>`
      const tag = url ? 'a' : 'div',
        link = url ? ` href="${escape(url)}" rel="noopener noreferrer" target="${escape(target)}"` : ''
      return `<${tag} id="slice-${s.id}" style="${style}"${link} title="${escape(s.message)}">${content}</${tag}>`
    })
    .join('\n')
  const html = `<!doctype html>
<html><head><meta charset="utf-8">
<link rel="icon" href="data:,">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file: data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${escape(d.slices[0].groupName || 'PhotoSuper')}</title>
<style>
*{box-sizing:border-box}body{margin:0}main{position:relative;width:min(100%,${d.width}px);aspect-ratio:${d.width}/${d.height};margin:auto}
main>*{position:absolute;display:flex;overflow:hidden;color:inherit;font:16px/1.4 system-ui,sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}
img{display:block;width:100%;height:100%}a:focus-visible{outline:3px solid #147eff;outline-offset:-3px}
</style></head>
<body><main>
${list}
</main></body></html>`
  return new TextEncoder().encode(html)
}
