import { check } from './surface.js'
import { curveLUT, makeAdjustment } from './adjustments.js'
import { linearMap, linearPoints } from './curve-record.js'

export const chartChannels = ['rgb', 'red', 'green', 'blue']
export const chartLabels = { rgb: 'RGB', red: '红', green: '绿', blue: '蓝' }
export const inkLabels = { cmyk: 'CMYK', cyan: '青', magenta: '洋红', yellow: '黄', black: '黑' }
const labLabels = { lightness: '明度 L', a: 'a', b: 'b' }
const grayLabels = { gray: '灰度' }
export const singleTone = (mode) => mode === 'Grayscale' || mode === 'Duotone'
export const chartFor = (mode) =>
  singleTone(mode) ? grayLabels : mode === 'Lab' ? labLabels : mode === 'CMYK' ? inkLabels : chartLabels
export function chartIndex(mode, key, a) {
  if (singleTone(mode)) {
    const rows = a?.values || a?.channels
    // Older PhotoSuper files used the master for grayscale. Preserve
    // the original location when editing such a curve.
    return rows?.[0] && !rows[1] && rows[0].length !== 0 ? 0 : 1
  }
  return (mode === 'Lab' ? 1 : 0) + Object.keys(chartFor(mode)).indexOf(key)
}
export function byteMap(row) {
  check(
    Array.isArray(row) &&
      row.length === 256 &&
      Array.from(row).every((v) => Number.isInteger(v) && v >= 0 && v <= 255),
    '铅笔曲线必须有 256 个 0 到 255 的整数',
  )
  return row.slice()
}
export function mapFromPoints(points) {
  return Array.from(curveLUT(points))
}
export function smoothMap(values, passes = 1) {
  let a = byteMap(values)
  check(Number.isInteger(passes) && passes >= 1 && passes <= 32, '平滑次数应为 1 到 32')
  for (let i = 0; i < passes; i++) {
    const sample = (j) => a[Math.max(0, Math.min(255, j))]
    a = a.map((v, j) =>
      j === 0 || j === 255
        ? v
        : (sample(j - 2) + 4 * sample(j - 1) + 6 * v + 4 * sample(j + 1) + sample(j + 2)) / 16,
    )
  }
  return a.map(Math.round)
}
export function fitMap(values) {
  const row = byteMap(values)
  let points = [
    [0, row[0]],
    [255, row[255]],
  ]
  let best,
    loss = Infinity
  while (true) {
    const curve = curveLUT(points)
    let split = 0,
      max = 0,
      squared = 0
    for (let i = 0; i < 256; i++) {
      const e = Math.abs(row[i] - curve[i])
      squared += e * e
      if (e > max) {
        split = i
        max = e
      }
    }
    if (squared < loss) {
      loss = squared
      best = { points, max, rms: Math.sqrt(loss / 256) }
    }
    if (points.length >= 19 || max === 0) return best
    points = [...points, [split, row[split]]].sort((a, b) => a[0] - b[0])
  }
}
export const curvePairs = (row) =>
  row?.length ? row.map(({ input, output }) => [input, output]) : linearPoints.map((p) => [...p])
export function curveInput(adjustment, mode, key, pencil = !!adjustment?.values) {
  const i = chartIndex(mode, key, adjustment)
  const table = adjustment?.values?.[i],
    pairs = curvePairs(adjustment?.channels?.[i])
  if (table?.length) return pencil ? byteMap(table) : fitMap(table).points
  return pencil ? mapFromPoints(pairs) : pairs
}
export function editCurve(old, o, mode) {
  const hasCurves = o.points !== undefined || o.curves !== undefined
  check(o.curveMode == null || ['pencil', 'points'].includes(o.curveMode), '请选择铅笔或控制点模式')
  const pencil = o.curveMode ? o.curveMode === 'pencil' : old ? !!old.values : o.maps !== undefined
  check(pencil ? !hasCurves : o.maps === undefined, '曲线模式不匹配，切换铅笔或控制点请明确设置 curveMode')
  const channels = Object.keys(chartFor(mode))
  const src = old?.values || old?.channels || []
  const change = !!old?.values !== pencil
  const rows = change
    ? src.map((row) => {
        if (!row?.length) return []
        return pencil
          ? mapFromPoints(curvePairs(row))
          : makeAdjustment('curves', fitMap(row).points).channels[0]
      })
    : src.slice()
  const put = (key, row) => {
    if (singleTone(mode) && key === 'rgb') key = 'gray'
    check(channels.includes(key), '未知曲线通道 ' + key)
    const id = chartIndex(mode, key, old)
    rows[id] = pencil ? byteMap(row) : makeAdjustment('curves', row).channels[0]
  }
  // Keep an explicit master for new multi-channel adjustments even
  // when the first user edit goes to an individual color component.
  if (!old && !singleTone(mode))
    rows[0] = pencil ? linearMap() : makeAdjustment('curves', linearPoints).channels[0]
  if (o.points !== undefined) put(channels[0], o.points)
  const inputs = pencil ? o.maps : o.curves
  if (inputs !== undefined) {
    check(typeof inputs === 'object' && inputs && !Array.isArray(inputs), '需要通道曲线参数')
    for (const [key, row] of Object.entries(inputs)) put(key, row)
  }
  if (!old && !rows.length) put(channels[0], pencil ? linearMap() : linearPoints)
  const out = { ...old, type: 'curves' }
  delete out.values
  delete out.channels
  out[pencil ? 'values' : 'channels'] = rows
  return out
}
