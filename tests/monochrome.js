// Synthetic hue-family weights and tint swatches for photoshop-reopen.jsx.
import { adjustmentSeries } from './adjustment-series.js'
const { series, finish } = adjustmentSeries(process.argv[2], 'bw', 'black & white')
const colors = [
  '#c68753',
  '#e1bd8c',
  '#f90011',
  '#007ffe',
  '#325951',
  '#6e01ec',
  '#989898',
  '#000000',
  '#ffffff',
  '#acf074',
  '#333333',
  '#02182d',
]
const weights = [
  [40, 60, 40, 60, 20, 80],
  [100, 100, 100, 100, 100, 100],
  [0, 0, 0, 0, 0, 0],
  [75, -21, 121, -25, 90, 34],
  [-200, 300, 50, -64, 206, 170],
  [9, 24, 57, 89, 31, -32],
  [0, 0, 100, 0, 0, 0],
]
const params = [
  ...colors.map((c) => [c, 0]),
  ...weights.map((_, i) => [null, i]),
  ['#325951', 4],
  ['#e0d004', 3],
  ['#781414', 0],
  ['#ff4614', 0],
  ['#ff0000', 0],
  ['#00ffff', 0],
  ['#3661cc', 0],
  ['#e3b017', 0],
].map(([color, i]) => {
  const [reds, yellows, greens, cyans, blues, magentas] = weights[i]
  return {
    reds,
    yellows,
    greens,
    cyans,
    blues,
    magentas,
    useTint: color != null,
    tintColor: color ?? colors[0],
  }
})
for (const depth of [8, 16, 32]) series('RGB', depth, params, 'none', (i) => i === 1 || i === 15)
finish()
