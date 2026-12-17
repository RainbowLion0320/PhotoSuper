// Modern and legacy transfer functions for photoshop-reopen.jsx.
import { adjustmentSeries } from './adjustment-series.js'
const { series, finish } = adjustmentSeries(process.argv[2], 'brightness', 'brightness/contrast')
const modern = [
  [30, 0],
  [-130, -89],
  [0, 50],
  [0, -60],
  [96, 54],
  [-37, 88],
  [125, -70],
  [135, 0],
  [-150, -100],
  [150, 100],
  [0, 0],
  [101, 12],
]
const legacy = [
  [25, 34],
  [-12, 50],
  [1, 0],
  [0, 100],
  [33, 22],
  [-34, 22],
  [-24, -32],
  [17, -69],
  [10, 98],
  [-7, -95],
  [15, 100],
  [-51, 99],
  [0, -100],
]
const settings = [...modern, ...legacy].map(([brightness, contrast], i) => ({
  brightness,
  contrast,
  useLegacy: i >= modern.length,
}))
for (const mode of ['RGB', 'Grayscale', 'Lab', 'CMYK'])
  for (const depth of mode === 'RGB' || mode === 'Grayscale' ? [8, 16, 32] : [8, 16]) {
    const params = settings.map((s, i) =>
      mode === 'RGB' || [1, 2, 6, 9, 10, 12, 15, 18, 19, 20, 22].includes(i) ? s : null,
    )
    series(mode, depth, params, 'none', (i) => i === 1 || i === 20)
  }
finish()
