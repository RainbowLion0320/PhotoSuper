// Search and copy support for a rebuilt, raster-backed print page.
// Type 3 character procedures set advances only. The page image contains
// the actual glyphs so there is no font substitution or second coat of ink.
import { signature } from './resources.js'
import { array, dec } from './pdf-writer.js'
import { positionedText } from './type-layout.js'
import { renderRegion } from './compositor.js'
import { check } from './surface.js'

const hex = (v, n = 2) => v.toString(16).padStart(n, '0')
function utf16(value) {
  let result = ''
  for (let i = 0; i < value.length; i++) result += hex(value.charCodeAt(i), 4)
  return result
}
function searchFont(w, font, procs) {
  const name = font.name
  const widths = [],
    names = [],
    programs = []
  const cmap = [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /' + name + ' def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<01> <FF>',
    'endcodespacerange',
  ]
  const rows = []
  for (const [i, g] of font.glyphs.entries()) {
    const label = '/g' + (i + 1)
    widths.push(g.width)
    names.push(label)
    if (!procs.has(g.width))
      procs.set(g.width, w.stream('', signature(g.width + ' 0 0 -215 ' + g.width + ' 800 d1\n'), false))
    programs.push(label + ' ' + procs.get(g.width))
    rows.push('<' + hex(i + 1) + '> <' + utf16(g.text) + '>')
  }
  while (rows.length) {
    const block = rows.splice(0, 100)
    cmap.push(block.length + ' beginbfchar', ...block, 'endbfchar')
  }
  cmap.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end', '')
  const unicode = w.stream('', signature(cmap.join('\n')))
  return w.object(
    '<</Type /Font/Subtype /Type3/Name /' +
      name +
      '/FontBBox [0 -235 1000 820]/FontMatrix [0.001 0 0 0.001 0 0]' +
      '/CharProcs <<' +
      programs.join(' ') +
      '>>/Resources <<>>' +
      '/Encoding <</Type /Encoding/Differences [1 ' +
      names.join(' ') +
      ']>>' +
      '/FirstChar 1/LastChar ' +
      widths.length +
      '/Widths ' +
      array(widths) +
      '/ToUnicode ' +
      unicode +
      '>>',
  )
}
function commands(w, runs, { height, scale, offset }) {
  const fonts = [],
    procs = new Map()
  const content = ['q', 'BT', '3 Tr']
  let font
  for (const run of runs) {
    const [a, b, c, d, x, y] = run.matrix
    const matrix = [
      scale * a,
      -scale * b,
      -scale * c,
      scale * d,
      offset + x * scale,
      offset + (height - y) * scale,
    ]
    content.push(matrix.map(dec).join(' ') + ' Tm')
    let text = ''
    for (const glyph of run.glyphs) {
      const key = glyph.width + ':' + glyph.text
      if (!font || (font.codes.size === 255 && !font.codes.has(key))) {
        if (text) content.push('<' + text + '> Tj')
        text = ''
        font = { name: 'PSearch' + (fonts.length + 1), glyphs: [], codes: new Map() }
        fonts.push(font)
        content.push('/' + font.name + ' 1 Tf')
      }
      if (!font.codes.has(key)) {
        font.glyphs.push(glyph)
        font.codes.set(key, font.glyphs.length)
      }
      text += hex(font.codes.get(key))
      if (text.length >= 4096) {
        content.push('<' + text + '> Tj')
        text = ''
      }
    }
    if (text) content.push('<' + text + '> Tj')
  }
  content.push('ET', 'Q', '')
  const dictionary = fonts.map((f) => '/' + f.name + ' ' + searchFont(w, f, procs)).join(' ')
  return { resources: '/Font <<' + dictionary + '>>', operators: content.join('\n') }
}

// Only use fully visible text layers. A mask, cover, clipped line or
// uncertain layout excludes the complete layer from the public text stream.
const opaque = (l) => !l.hidden && (l.opacity ?? 1) > 0
const masked = (l) => l.clipping || l.mask || l.realMask || l.vectorMask || l.filterMask || l.knockout
function covered(l, box) {
  if (l.effects && !l.effects.disabled) return true
  if (!l.canvas) return !!(l.vectorFill || l.placedLayer || l.adjustment || l.text)
  const x = l.left || 0,
    y = l.top || 0
  const left = Math.max(x, box.x),
    top = Math.max(y, box.y)
  const width = Math.min(x + l.canvas.width, box.x + box.width) - left
  const height = Math.min(y + l.canvas.height, box.y + box.height) - top
  if (width <= 0 || height <= 0) return false
  const data = l.canvas.getContext('2d').getImageData(left - x, top - y, width, height).data
  for (let i = 3; i < data.length; i += 4) if (data[i]) return true
  return false
}
function without(list, target) {
  return list.map((l) =>
    l === target ? { ...l, hidden: true } : l.children ? { ...l, children: without(l.children, target) } : l,
  )
}
function changed(run, a, b, box) {
  const { l, t, r, b: bottom } = run.bounds
  for (let y = Math.floor(t); y < Math.ceil(bottom); y++)
    for (let x = Math.floor(l); x < Math.ceil(r); x++) {
      const i = 4 * ((y - box.y) * box.width + x - box.x)
      // Compare against white paper in premultiplied form. Rounding at
      // antialiased edges can change a matching foreground by one code.
      for (let k = i; k < i + 3; k++) {
        const ink = (255 - a[k]) * a[i + 3]
        const paper = (255 - b[k]) * b[i + 3]
        if (Math.abs(ink - paper) >= 3 * 255) return true
      }
    }
  return false
}
function candidate(doc, l, above) {
  const t = l.text
  if (
    !l.canvas ||
    l.textProtected ||
    l.outsideClip ||
    !(l.fillOpacity ?? 1) ||
    !t.text?.trim() ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/u.test(t.text)
  )
    return
  const runs = positionedText(t)
  if (!runs.length) return
  let x = doc.width,
    y = doc.height,
    right = 0,
    bottom = 0
  const ink = []
  for (const run of runs) {
    if (run.glyphs.some((g) => g.text.length > 128 || !Number.isSafeInteger(g.width))) return
    if (!run.glyphs.some((g) => g.text.trim())) continue
    const p = run.bounds
    if (!(p.l >= 0 && p.t >= 0 && p.r <= doc.width && p.b <= doc.height && p.r > p.l && p.b > p.t)) return
    x = Math.min(x, Math.floor(p.l))
    y = Math.min(y, Math.floor(p.t))
    right = Math.max(right, Math.ceil(p.r))
    bottom = Math.max(bottom, Math.ceil(p.b))
    ink.push(run)
  }
  if (!ink.length) return
  const box = { x, y, width: right - x, height: bottom - y }
  if (above.some((layer) => covered(layer, box))) return
  // Identical ink and background or missing glyph caches must not yield
  // searchable strings. Compare only the candidate's area, without mutating
  // layer states or rendering the whole document for each text run.
  const view = (layers) =>
    renderRegion(doc, box, layers).getContext('2d').getImageData(0, 0, box.width, box.height).data
  const a = view(doc.layers),
    b = view(without(doc.layers, l))
  if (!ink.every((run) => changed(run, a, b, box))) return
  return { runs, x, y }
}
export function searchText(w, doc, geometry) {
  const above = [],
    include = []
  let count = 0,
    characters = 0
  function visit(layers, show = true, blocked = false) {
    for (let i = layers.length - 1; i >= 0; i--) {
      const layer = layers[i],
        visible = show && opaque(layer)
      const skip = blocked || masked(layer)
      if (layer.children) {
        visit(layer.children, visible, skip)
        if (visible && layer.effects && !layer.effects.disabled) above.push(layer)
        continue
      }
      if (layer.text) {
        count++
        let item
        if (visible && !skip && !geometry.clip) {
          try {
            item = candidate(doc, layer, above)
          } catch {
            /* Unsupported layout stays raster-only. */
          }
        }
        if (item) {
          include.push(item)
          for (const run of item.runs) characters += run.glyphs.length
          check(characters <= 1000000, '可搜索文字超过单页容量，请拆分为多页或关闭可搜索文字')
        }
      }
      if (visible) above.push(layer)
    }
  }
  visit(doc.layers)
  const runs = include.sort((a, b) => a.y - b.y || a.x - b.x).flatMap((row) => row.runs)
  return {
    stats: { layers: include.length, skipped: count - include.length, characters },
    ...(runs.length ? commands(w, runs, geometry) : { resources: '', operators: '' }),
  }
}
