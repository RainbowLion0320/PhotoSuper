// ICC.1 curveType and parametricCurveType for display and working-space transfer.
export function trc(bytes) {
  if (!bytes || bytes.length < 12) return
  const input = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const type = String.fromCharCode(...bytes.subarray(0, 4))
  if (type === 'curv') {
    const count = input.getUint32(8)
    if (!count) return (x) => x
    if (12 + count * 2 > bytes.length) return
    if (count === 1) {
      const gamma = input.getUint16(12) / 256
      return (x) => x ** gamma
    }
    const value = (i) => input.getUint16(12 + 2 * i) / 65535
    return (x) => {
      const p = x * (count - 1),
        i = Math.floor(p),
        a = value(i)
      return i + 1 < count ? a + (value(i + 1) - a) * (p - i) : a
    }
  }
  if (type !== 'para') return
  const kind = input.getUint16(8),
    n = [1, 3, 4, 5, 7][kind]
  if (!n || 12 + 4 * n > bytes.length) return
  const [g, a, b, c, d, e = 0, f = 0] = Array.from(
    { length: n },
    (_, j) => input.getInt32(12 + 4 * j) / 65536,
  )
  if (!kind) return (x) => x ** g
  if (kind < 3) return (x) => (a * x + b > 0 ? (a * x + b) ** g : 0) + (c || 0)
  return (x) => (x >= d ? (a * x + b) ** g + e : c * x + f)
}

// Invert monotonic profile transfer on the inclusive Photoshop word grid.
export function curveTables(decode, gamma = 1) {
  if (!decode) return
  const max = 32768
  const input = new Float32Array(max + 1),
    output = new Float32Array(max + 1)
  for (let i = 0; i <= max; i++) {
    const v = decode(i / max)
    if (!Number.isFinite(v) || v < -0.001 || v > 1.001) return
    input[i] = Math.min(1, Math.max(0, v)) ** (1 / gamma)
    if (i && input[i] < input[i - 1]) {
      // Rec.709's rounded breakpoint has a tiny downward step. Use its
      // running maximum for inversion, but reject non-monotone profiles.
      if (input[i - 1] - input[i] > 0.0002) return
      input[i] = input[i - 1]
    }
  }
  if (input[0] > 0.001 || input[max] < 0.999) return
  let i = 1
  for (let j = 0; j <= max; j++) {
    const target = j / max
    while (i < max && target > input[i]) i++
    const a = input[i - 1],
      b = input[i]
    output[j] = (i - 1 + (target > a && b > a ? Math.min(1, (target - a) / (b - a)) : 0)) / max
  }
  return { input, output }
}
