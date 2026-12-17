import test from 'node:test'
import assert from 'node:assert/strict'
import { gradientTable } from '../core/fills.js'

function table(stops, smoothness = 0, method = 'classic') {
  const colorStops = stops.map(([location, r, midpoint = 0.5]) => ({
    location,
    midpoint,
    color: { r, g: r, b: r },
  }))
  const opacityStops = colorStops.map(({ location, midpoint, color }) => ({
    opacity: color.r / 255,
    location,
    midpoint,
  }))
  return gradientTable({ colorStops, opacityStops, type: 'solid', smoothness }, method)
}
function close(a, b, tolerance = 0.2) {
  assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b)
}
test('midpoints are read from the right-hand color and opacity stops', () => {
  const lut = table([
    [0, 0, 0.3],
    [0.5, 132, 0.7],
    [1, 0],
  ])
  const native = [0, 23.56, 47.13, 76.96, 132, 98.99, 66, 33]
  for (const [i, v] of native.entries()) {
    close(255 * lut[i * 2048], v)
    close(255 * lut[i * 2048 + 3], v)
  }
})
test('smooth opacity and color curves follow the native ramp and preserve adjacent extremes', () => {
  for (const [method, gray, opacity] of [
    ['classic', 21.42, 21.42],
    ['linear', 81.82, 49.7],
    ['perceptual', 1.88, 1.8],
  ]) {
    const lut = table(
      [
        [0, 0],
        [1, 255],
      ],
      1,
      method,
    )
    close(255 * lut[2048], gray)
    close(255 * lut[2051], opacity)
    const plateau = table(
      [
        [0, 0],
        [0.375, 0],
        [0.75, 255],
        [1, 255],
      ],
      1,
      method,
    )
    for (const x of [0, 0.15, 0.3, 0.375, 0.75, 0.85, 0.9, 1]) {
      const i = 4 * Math.round(4096 * x)
      close(plateau[i], Number(x >= 0.75), 0.0001)
      close(plateau[i + 3], Number(x >= 0.75), 0.0001)
    }
  }
})

test('modern gradients use independent opacity curves and preserve stop alignment', () => {
  const g = {
    type: 'solid',
    colorStops: [
      { location: 0, color: { r: 255, g: 255, b: 255 } },
      { location: 1, color: { r: 255, g: 255, b: 255 } },
    ],
    opacityStops: [
      { location: 0, opacity: 0.2 },
      { location: 1, opacity: 0.8 },
    ],
  }
  const sample = (depth, method, n) => gradientTable(g, method, { depth })[n * 4 + 3] * 255
  for (const [depth, method, left, center] of [
    [16, 'linear', 51, 139.31],
    [16, 'perceptual', 51, 114.89],
    [32, 'linear', 88.12, 161.36],
    [32, 'perceptual', 88.12, 146.74],
    [32, 'smooth', 88.12, 146.74],
  ]) {
    close(sample(depth, method, 0), left)
    close(sample(depth, method, 2048), center)
  }
})
test('D50 tangent limits preserve negative and over-white HDR values', () => {
  const ramp = (colors, depth) =>
    gradientTable(
      {
        type: 'solid',
        smoothness: 1,
        colorStops: colors.map((color, i) => ({ location: i / (colors.length - 1), color })),
      },
      'linear',
      { depth },
    )
  const values = ramp(['#ff1800', '#faaa52', '#16d195', '#5172ed', '#892fd8'], 32)
  const decode = (x) => Math.sign(x) * Math.abs(x) ** 2.2 * 255
  for (const [n, v] of [
    [512, 264.7],
    [1536, 129.6],
    [2560, -7.2],
  ])
    close(decode(values[n * 4]), v, 0.3)
  close(ramp(['#1b81fd', '#2152be', '#c9132e'], 16)[1024 * 4], 0, 0.01)
})
test('smooth uses explicit midpoint knots, even when the ramp turns back or has coincident stops', () => {
  const gray = (pairs, sm) =>
    gradientTable(
      {
        smoothness: sm,
        colorStops: pairs.map(([location, r, midpoint]) => ({
          location,
          midpoint,
          color: { r, g: r, b: r },
        })),
      },
      'smooth',
      { depth: 32 },
    )
  const sample = (lut, i) => Math.abs(lut[i * 4]) ** (2.2 / 3)
  const pairs = [
    [0, 0],
    [1, 255, 0.25],
  ]
  const lut = gray(pairs, 0)
  for (const [i, y] of [
    [512, 0.287809],
    [1024, 0.5],
    [2048, 0.713446],
    [3072, 0.873797],
  ])
    close(sample(lut, i), y, 0.0001)
  assert.deepEqual(lut, gray(pairs, 1))
  const tight = gray([
    [0, 80],
    [0.1, 224, 0.05],
    [0.12, 106, 0.05],
    [1, 193, 0.05],
  ])
  for (const [i, y] of [
    [410, 0.9093],
    [411, 0.9056],
    [413, 0.8982],
    [414, 0.7173],
  ])
    close(sample(tight, i), y, 0.0001)
  const jump = gray([
    [0, 80],
    [0.25, 224],
    [0.25, 106],
    [1, 193],
  ])
  close(sample(jump, 1023), 0.90932, 0.0001)
  close(sample(jump, 1024), 0.52532, 0.0001)
})
test('locations and midpoints use descriptor resolution without changing the editable stops', () => {
  const exact = table([
    [0, 12],
    [0.25, 42, 0.05],
    [1, 204, 0.95],
  ])
  const rounded = table([
    [0, 12],
    [0.250001, 42, 0.01],
    [1, 204, 0.98],
  ])
  assert.deepEqual(rounded, exact)
  const a = table(
    [
      [0, 0],
      [0, 255],
      [1, 255],
    ],
    0,
    'smooth',
  )
  assert.ok(a.every(Number.isFinite))
  assert.equal(a[3], 1)
})
