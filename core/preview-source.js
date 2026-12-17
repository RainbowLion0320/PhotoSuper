// A third-party writer may leave a solid placeholder in the merged image
// without clearing hasRealMergedData. Never replace the original on open.
// The hint and the explicit edit stay separate, so legitimate flat artwork
// and effects that require the source application remain under user control.
export function rebuildIssue(d) {
  if (!d.compatibility?.editable) return '当前文档为只读，无法更新预览。'
  if (d.missingLayers || d.flattened || !d.layers?.length)
    return '没有可用于重建预览的独立图层。'
  if (d.fixedChannels) return '此颜色模式使用固定通道，无法按图层重建预览。'
}

export function previewState(d) {
  if (!d.original || rebuildIssue(d)) return
  if (d.rebuiltComposite) return 'rebuilt'
  if (d.compositeIncomplete || d.versionInfo?.hasRealMergedData === false) return 'missing'
  if (d.solidPreview && d.recompose !== true) return 'solid'
}

// Short-circuit on the first nonconstant row. Check alpha separately and
// ignore color hidden by full transparency. Bound scratch space to one strip.
function solidColor(canvas) {
  const { width, height } = canvas
  const ctx = canvas.getContext('2d')
  const first = ctx.getImageData(0, 0, 1, 1).data
  for (let y = 0; y < height;) {
    const rows = Math.min(y ? 64 : 1, height - y)
    const p = ctx.getImageData(0, y, width, rows).data
    for (let i = 0; i < p.length; i += 4) {
      if (p[i + 3] !== first[3] || (first[3] &&
          (p[i] !== first[0] || p[i + 1] !== first[1] || p[i + 2] !== first[2]))) return
    }
    y += rows
  }
  return first
}

export function suspectSolidPreview(d, renderRegion) {
  // The 8-bit display can look uniform even when the HDR samples differ.
  // Larger or unusual documents still have the manual comparison command.
  if (d.depth !== 8 || !['RGB', 'Grayscale'].includes(d.mode) || !d.original ||
      !d.composite || d.recompose || rebuildIssue(d) ||
      d.width * d.height > 16777216 || d.layers.length > 256) return false
  try {
    const color = solidColor(d.composite)
    if (!color) return false
    const width = Math.min(64, d.width), height = Math.min(64, d.height)
    const seen = new Set()
    function sample(cx, cy) {
      const x = Math.min(d.width - width, Math.max(0, Math.floor(cx - width / 2)))
      const y = Math.min(d.height - height, Math.max(0, Math.floor(cy - height / 2)))
      const key = y * d.width + x
      if (seen.has(key)) return false
      seen.add(key)
      const tile = renderRegion(d, { x, y, width, height })
      const p = tile.getContext('2d').getImageData(0, 0, width, height).data
      for (let i = 0; i < p.length; i += 4) {
        if (Math.abs(p[i + 3] - color[3]) > 8) return true
        for (let k = 0; k < 3; k++)
          if (Math.abs(p[i + k] * p[i + 3] - color[k] * color[3]) > 8 * 255) return true
      }
      return false
    }
    if (sample(d.width / 2, d.height / 2)) return true
    for (const l of d.layers) {
      if (seen.size >= 4) break
      if (!l.hidden && l.canvas && sample((l.left || 0) + l.canvas.width / 2,
          (l.top || 0) + l.canvas.height / 2)) return true
    }
  } catch {
    // Failed optional sampling must never prevent opening an original.
  }
  return false
}
