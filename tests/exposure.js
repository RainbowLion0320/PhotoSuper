// Generate untagged and ICC-tagged exposure steps for photoshop-reopen.jsx.
import { adjustmentSeries } from './adjustment-series.js'
const { series, finish } = adjustmentSeries(process.argv[2], 'ev', 'exposure')
const stops = [
  [1],
  [2],
  [-2],
  [-0.5],
  [0, 1, 0.1],
  [0, 1, -0.18],
  [0, 1.36],
  [0, 0.65],
  [0.37, 1.13, 0.05],
  [-0.72, 1.76, -0.044],
  [2.31, 0.7, 0.012],
  [0.63, 1.05],
  [0, 1, 0],
]
const profiles = [
  'srgb',
  'adobe-rgb',
  'linear-srgb',
  'prophoto-rgb',
  'display-p3',
  'rec709',
  'dci-p3',
  'rec2020',
]
for (const mode of ['RGB', 'Grayscale'])
  for (const depth of [8, 16, 32]) {
    const tagged = mode === 'RGB' ? profiles : ['sgray']
    for (const profile of depth === 16 ? ['none', ...tagged] : ['none']) {
      series(
        mode,
        depth,
        stops.map(([exposure, gamma = 1, offset = 0], i) =>
          profile === 'none' || [0, 5, 8, 9].includes(i) ? { exposure, gamma, offset } : null,
        ),
        profile,
        (i) => i === 9,
      )
    }
  }
finish()
