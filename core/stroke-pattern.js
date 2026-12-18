// Normalize the drawing copy only. Zero-size dots have a small advance.
// At 72, 144 and 300 ppi, native PSD tests collapse gaps below 0.5, 1 or 1.5 pixels
// according to the cap. Joined gaps add. Joined marks keep the longer one.
export function strokeDashes(dashes, cap, center) {
  if (!dashes?.length) return []
  const minimum = center ? (cap === 'square' ? 0.01 : 0.001) : 0.11
  const dots = cap === 'round' || cap === 'square'
  const minimumGap = cap === 'square' ? 1.5 : cap === 'round' ? 1 : 0.5
  const out = []
  for (let i = 0; i < dashes.length; i++) {
    const mark = i % 2 === 0
    const v = dashes[i]
    if (!Number.isFinite(v) || v < 0) return null
    if (mark ? !dots && v < 0.5 : v < minimumGap) continue
    const size = mark && dots ? Math.max(v, minimum) : v
    if ((out.length % 2 === 0) === mark) out.push(size)
    else if (out.length) out[out.length - 1] = mark ? Math.max(size, out.at(-1)) : size + out.at(-1)
  }
  return out.length < 2 ? [] : out
}

export function dashAppearance(dashes = [], cap = 'butt', center = false, scale = 1) {
  const pixels = scale === 1 ? dashes : dashes.map(v => v * scale)
  const sizes = strokeDashes(pixels, cap, center)
  if (
    !sizes ||
    dashes.some((v) => !Number.isFinite(v) || v < 0 || v > 4096) ||
    dashes.length > 64 ||
    (dashes.length && !dashes.some((v) => v > 0))
  )
    return { error: '虚线最多 64 个数值，每个在 0 到 4096 之间，且不能全为零。' }
  const changed = sizes.length !== pixels.length || sizes.some((v, i) => v !== pixels[i])
  const pattern = sizes.length % 2 ? [...sizes, ...sizes] : sizes
  const period = pattern.reduce((total, v) => total + v, 0)
  let warning
  if (dashes.length === 1) warning = '单个数值会显示为实线。Photoshop 另存时会清空它，请补一个间隔。'
  else if (!sizes.length && dashes.length) warning = '这组短线或间隔会合并成实线。请加长线段或增大间隔。'
  else if (changed && sizes.length < dashes.length) warning = '过短的线段或间隔已合并。文件保留输入值。'
  return { pattern, period, changed, warning }
}
