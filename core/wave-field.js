// The displacement tables are functions of the seed alone. Fitted against
// coordinate ramps at several depths, generator counts and scales. The
// fixed-point phase unit and truncation matter even at small displacements.
const radians = 0.9999971644 / 65536
// The phase step uses a fixed-point half turn divided by wavelength. Pixel weights use both endpoints of a 0..255 interval.
const halfTurn = 205884
function offset(v) {
  const t = Math.floor(v * 256 - 0.5)
  const cell = Math.floor(t / 256)
  return cell + (t - cell * 256) / 255
}

function harmonic(phase, strength) {
  return (Math.floor(Math.cos(phase * radians) * 65536) * strength) / 65536
}

function generator(seed) {
  let state = seed | 0
  return () => {
    state = Math.trunc(Math.cos(state * radians) * 0x40000000)
    return state & 0xffff
  }
}

export function waveField(f, width, height) {
  const next = generator(f.randomSeed)
  const dx = new Float64Array(height)
  const dy = new Float64Array(width)
  const count = Math.max(1, Math.min(999, f.numberOfGenerators))
  const { type, amplitude, wavelength } = f
  for (let j = 0; j < count; j++) {
    const py = next() * 4
    const r = next()
    const t = next()
    const px = next() * 4
    const length = Math.max(1, wavelength.min + ((wavelength.max - wavelength.min) * r) / 65536)
    const amount = type === 'square' ? t : r - (t >> 2)
    const amplitudeUnits = amplitude.min * 65536 + (amplitude.max - amplitude.min) * amount
    const strength = Math.floor(amplitudeUnits / 4) / (16384 * 128)
    if (type === 'sine') {
      const step = Math.floor(halfTurn / length)
      for (let i = 0; i < height; i++) dx[i] += harmonic(px + i * step, strength)
      for (let i = 0; i < width; i++) dy[i] += harmonic(py + i * step, strength)
    } else {
      const period = Math.max(2, Math.floor(length))
      const half = period >> 1
      const quarter = half >> 1
      const slope = Math.floor(amplitudeUnits / (half * 2)) / (32768 * 128)
      for (let i = 0, n = Math.max(width, height); i < n; i++) {
        const pos = i % period
        const v =
          type === 'square'
            ? pos < half
              ? strength
              : -strength
            : (Math.min(pos, 2 * half - pos) - quarter) * slope
        if (i < height) dx[i] += v
        if (i < width) dy[i] += v
      }
    }
  }
  for (let i = 0; i < height; i++) dx[i] = offset(dx[i] * f.scale.x)
  for (let i = 0; i < width; i++) dy[i] = offset(dy[i] * f.scale.y)
  return { dx, dy }
}
