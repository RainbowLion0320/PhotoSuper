import { nativeData } from './precision.js'

// Some filter caches predate 32-bit ZIP prediction. Photoshop 27 can
// reinterpret the data as predicted and even change its marker to 3 on
// resave without changing the inflated stream. Accept the old interpretation
// only when both the composite and coverage contradict the new one.
const isCoverage = (x) => Number.isFinite(x) && x >= 0 && x <= 1
const invalid = (canvas) => nativeData(canvas)?.data.some((x) => !Number.isFinite(x))
const floating = (c) => c?.compressionMode === 2
function repairPrediction(row, decode) {
  const input = row.input,
    sheet = input.channels.at(-1)
  if (!sheet || !input.channels.every((c) => !c || c.compressionMode === 3)) return false
  const w = input.right - input.left,
    h = input.bottom - input.top
  if (decode(sheet, w, h, 32).every(isCoverage)) return false
  const channels = input.channels.map((c) => c && { ...c, compressionMode: 2 })
  if (!decode(channels.at(-1), w, h, 32).every(isCoverage)) return false
  for (const c of channels.slice(0, -1)) if (c && !decode(c, w, h, 32).every(Number.isFinite)) return false
  if (row.mask?.channel?.compressionMode === 3) {
    const m = row.mask,
      mw = m.right - m.left,
      mh = m.bottom - m.top
    const coverage = decode(m.channel, mw, mh, 32)
    if (!coverage.every(isCoverage)) {
      const channel = { ...m.channel, compressionMode: 2 }
      if (!decode(channel, mw, mh, 32).every(isCoverage)) return false
      row.mask = { ...m, channel }
    }
  }
  row.input = { ...input, channels }
  return true
}
function extendsOutside(layer, input) {
  const { left, top, canvas } = layer,
    right = left + canvas.width,
    bottom = top + canvas.height
  if (input.left <= left && input.top <= top && input.right >= right && input.bottom >= bottom) return false
  // Require actual painted coverage outside the input. An oversized layer
  // rectangle with a transparent border is normal and needs no rewrite.
  const native = nativeData(canvas)
  const ctx = native ? null : canvas.getContext('2d')
  for (let y = 0; y < canvas.height; y += 64) {
    const rows = Math.min(64, canvas.height - y)
    const bytes = native?.data || ctx.getImageData(0, y, canvas.width, rows).data
    for (let j = 0; j < rows; j++) {
      const row = y + j,
        offset = (native ? row : j) * canvas.width * 4 + 3
      const across = top + row < input.top || top + row >= input.bottom
      const a = across ? canvas.width : Math.min(canvas.width, Math.max(0, input.left - left))
      for (let i = 0; i < a; i++) if (bytes[offset + 4 * i] > 0) return true
      if (!across)
        for (let i = Math.max(0, input.right - left); i < canvas.width; i++)
          if (bytes[offset + 4 * i] > 0) return true
    }
  }
  return false
}
export function checkFilterCaches(doc, store, layers, warn, decode) {
  const info = { zip32: 0, prediction: 0, extent: 0, recompose: false }
  const damaged = doc.depth === 32 && doc.composite && invalid(doc.composite)
  for (const layer of layers) {
    const p = layer.placedLayer,
      row = p?.filter && store.byId.get(p.placed)
    if (!row || !layer.canvas) continue
    if (row.input.depth === 32) {
      if (damaged && repairPrediction(row, decode)) info.prediction++
      const zip = row.input.channels.some(floating)
      const mask = floating(row.mask?.channel)
      if (zip || mask) {
        row.recodeInput = zip
        row.recodeMask = mask
        info.zip32++
      }
    }
    if (p.filter.enabled && extendsOutside(layer, row.input)) {
      row.extend = true
      info.extent++
    }
  }
  if (!info.zip32 && !info.extent) return
  if (info.zip32)
    warn(
      '检测到 ' +
        info.zip32 +
        ' 处旧版 32 位智能滤镜 ZIP 缓存。修改后保存或批量迁移会按 Photoshop 的浮点预测格式重新编码。',
    )
  if (info.extent)
    warn('检测到 ' + info.extent + ' 处滤镜效果超出输入缓存。修改后保存或批量迁移会补齐透明边缘。')
  if (
    damaged &&
    info.prediction &&
    !doc.missingLayers &&
    !layers.some((l) => l.canvas && invalid(l.canvas))
  ) {
    info.recompose = true
    doc.recompose = true
    doc.compositeIncomplete = true
    warn('原稿的 HDR 合成图含无效值，已从有效图层重建显示。请保存修复副本并核对智能滤镜。')
  }
  doc.filterRepairs = info
}
