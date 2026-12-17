// Compare composited pixels on black *and* white. Invisible RGB is irrelevant,
// while transparency errors in either dark or light subjects remain visible.
export function compareCanvases(a, b, { tolerance = 2, difference, gain = 4, peakMap } = {}) {
  if (!a || !b || a.width !== b.width || a.height !== b.height) throw new Error('对照画布尺寸不匹配')
  const { width, height } = a
  const left = a.getContext('2d'),
    right = b.getContext('2d'),
    out = difference?.getContext('2d')
  if (difference && (difference.width !== width || difference.height !== height))
    throw new Error('差异图尺寸不匹配')
  let sum = 0,
    square = 0,
    max = 0,
    changed = 0,
    affected = 0,
    alphaMax = 0
  const hist = new Uint32Array(256)
  const rows = Math.max(1, Math.floor(524288 / width))
  let x0 = width,
    y0 = height,
    x1 = 0,
    y1 = 0
  for (let y = 0; y < height; y += rows) {
    const h = Math.min(height - y, rows)
    const x = left.getImageData(0, y, width, h).data,
      z = right.getImageData(0, y, width, h).data
    const view = out?.createImageData(width, h)
    for (let i = 0; i < x.length; i += 4) {
      const aa = x[i + 3],
        ab = z[i + 3],
        da = aa - ab
      let peak = Math.abs(da)
      alphaMax = Math.max(alphaMax, peak)
      for (let j = i; j < i + 3; j++) {
        const black = Math.round((x[j] * aa) / 255) - Math.round((z[j] * ab) / 255)
        const error = Math.max(Math.abs(black), Math.abs(black - da))
        peak = Math.max(peak, error)
        sum += error
        square += error * error
        if (view) view.data[j] = error * gain
      }
      if (view) view.data[i + 3] = 255
      // Keep the maximum error in each overview cell. Downsampling a
      // full-size difference image would hide isolated defects on a large page.
      if (peak && peakMap) {
        const p = i >>> 2
        const col = Math.floor(((p % width) * peakMap.width) / width)
        const row = Math.floor(((y + Math.floor(p / width)) * peakMap.height) / height)
        const j = row * peakMap.width + col
        if (peak > peakMap.data[j]) peakMap.data[j] = peak
      }
      hist[peak]++
      max = Math.max(max, peak)
      if (peak) changed++
      if (peak > tolerance) {
        affected++
        const p = i >>> 2,
          col = p % width,
          row = y + Math.floor(p / width)
        x0 = Math.min(x0, col)
        x1 = Math.max(x1, col + 1)
        y0 = Math.min(y0, row)
        y1 = Math.max(y1, row + 1)
      }
    }
    if (view) out.putImageData(view, 0, y)
  }
  const pixels = width * height
  let p99 = 0,
    count = hist[0]
  while (count < pixels * 0.99) count += hist[++p99]
  return {
    pixels,
    changed,
    affected,
    tolerance,
    max,
    alphaMax,
    mae: sum / (3 * pixels),
    rmse: Math.sqrt(square / (3 * pixels)),
    p99,
    bounds: affected ? [x0, y0, x1, y1] : null,
  }
}
