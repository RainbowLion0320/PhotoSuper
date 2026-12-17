import { check, number, surface } from './surface.js'
import { parseHex } from './colors.js'
import { scanPSD } from './preserve.js'
import { compositePlanes, unpackRows } from './merged.js'
import { displayCanvas } from './color-view.js'
import { renderDocument } from './raster.js'

const process = ['Cyan', 'Magenta', 'Yellow', 'Black']
const round = (x) => Math.round(x * 100) / 100
// This reads the actual exported separations. The display image is reduced,
// but peak coverage and the denominator come from every physical pixel.
export function inkProof(doc) {
  const { width: w, height: h } = doc,
    pixels = w * h
  const scale = Math.min(1, 660 / w, 470 / h),
    width = Math.max(1, Math.round(w * scale)),
    height = Math.max(1, Math.round(h * scale))
  const cmyk = doc.mode === 'CMYK'
  const proof = {
    width,
    height,
    pixels,
    mode: doc.mode,
    plates: [],
    preview: new Uint8ClampedArray(width * height * 4),
  }
  const rows = proof.plates
  if (cmyk || doc.mode === 'Multichannel') {
    const s = scanPSD(doc.original)
    check(s.depth === 8 && !s.hasMergedAlpha, '请用回读的 8 位印刷副本检查色版')
    const planes = compositePlanes(doc.original, s).list.map((p) => unpackRows(p, w, h, false))
    const offset = cmyk ? 4 : 0
    for (const [i, plane] of planes.entries()) {
      const primary = i < offset,
        meta = doc.plates?.[i - offset]
      const color = primary ? ['#00aff0', '#ed1687', '#ffe000', '#000000'][i] : meta?.color || '#000000'
      const name = primary ? process[i] : meta?.name || 'Ink ' + (i + 1)
      let min = 255,
        max = 0,
        sum = 0
      for (let j = 0; j < pixels; j++) {
        const ink = 255 - plane[j]
        min = Math.min(min, ink)
        max = Math.max(max, ink)
        sum += ink
      }
      const thumb = new Uint8Array(width * height)
      for (let y = 0, p = 0; y < height; y++) {
        const row = Math.floor(((y + 0.5) * h) / height) * w
        for (let x = 0; x < width; x++) thumb[p++] = plane[row + Math.floor(((x + 0.5) * w) / width)]
      }
      rows.push({
        name,
        color,
        primary,
        min: round((min * 100) / 255),
        max: round((max * 100) / 255),
        mean: round((sum * 100) / (pixels * 255)),
        thumb,
      })
    }
    if (cmyk) {
      const bins = new Uint32Array(1021)
      const peaks = new Uint16Array(width * height)
      const [c, m, y, k] = planes
      let peak = -1,
        at = 0
      for (let j = 0, p = 0; j < h; j++) {
        const row = Math.floor((j * height) / h) * width
        for (let i = 0; i < w; i++, p++) {
          const amount = 1020 - c[p] - m[p] - y[p] - k[p]
          bins[amount]++
          if (amount > peak) {
            peak = amount
            at = p
          }
          const q = row + Math.floor((i * width) / w)
          peaks[q] = Math.max(peaks[q], amount)
        }
      }
      proof.tac = { bins, peaks, peak: round((peak * 100) / 255), x: at % w, y: Math.floor(at / w) }
    }
  }
  if (doc.mode === 'Multichannel') proof.preview.fill(255)
  else {
    const ctx = surface(width, height).getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(renderDocument(doc), 0, 0, width, height)
    const img = displayCanvas(doc, ctx.canvas).getContext('2d').getImageData(0, 0, width, height)
    proof.preview.set(img.data)
  }
  for (const p of rows.filter((p) => !p.primary)) {
    const { r, g, b } = parseHex(p.color)
    const weights = [r, g, b].map((v) => (1 - v / 255) / 255)
    for (let i = 0, k = 0; i < p.thumb.length; i++, k += 4) {
      const ink = 255 - p.thumb[i]
      for (let c = 0; c < 3; c++) proof.preview[k + c] *= 1 - ink * weights[c]
    }
  }
  return proof
}
export function inkReport(proof, limit = 300) {
  const report = {
    mode: proof.mode,
    pixels: proof.pixels,
    inks: proof.plates.map(({ thumb, ...row }, index) => ({ index, ...row })),
  }
  if (proof.tac) {
    number(limit, 0, 400)
    const { bins, peak, x, y } = proof.tac
    let over = 0
    for (let j = 0; j < bins.length; j++) if (j * 100 > limit * 255) over += bins[j]
    report.process = { limit, peak, x, y, over, percent: round((over * 100) / proof.pixels) }
  }
  return report
}
export function inkPreview(
  proof,
  view = 'composite',
  limit = 300,
  canvas = surface(proof.width, proof.height),
) {
  const { width, height, preview, plates, tac } = proof
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d'),
    img = ctx.createImageData(width, height)
  const dst = img.data
  if (view === 'composite') dst.set(preview)
  else if (view === 'total') {
    check(tac, '总墨量视图需要 CMYK 色版')
    number(limit, 0, 400)
    for (let i = 0, p = 0; i < tac.peaks.length; i++, p += 4) {
      const v = Math.round(100 + 0.14 * preview[p] + 0.33 * preview[p + 1] + 0.08 * preview[p + 2])
      const warn = tac.peaks[i] * 100 > limit * 255
      dst[p] = warn ? 241 : v
      dst[p + 1] = warn ? 55 : v
      dst[p + 2] = warn ? 108 : v
      dst[p + 3] = 255
    }
  } else {
    const plane = plates[view]?.thumb
    check(plane, '找不到要查看的印版')
    for (let i = 0, p = 0; i < plane.length; i++, p += 4) {
      dst[p] = dst[p + 1] = dst[p + 2] = plane[i]
      dst[p + 3] = 255
    }
  }
  ctx.putImageData(img, 0, 0)
  return canvas
}
