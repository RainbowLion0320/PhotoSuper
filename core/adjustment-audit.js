// Comparing just the layer class would miss changed channel order, a
// silently discarded pencil map, or a stale preset overriding new values.
import { mapDifference } from './gradient-map.js'
import { readSettings } from './adjustment-edit.js'
import { sameBytes, levelKeys, levelDefaults } from './curve-record.js'

function rowsOf(a) {
  return a.values || a.channels || []
}
export function adjustmentDifference(mode, a, b) {
  if (a?.type !== b?.type) return 'type'
  if (!a || a.type === 'invert') return
  if (a.type === 'curves' || a.type === 'levels') {
    if (!!a.values !== !!b.values) return 'curveMode'
    const left = rowsOf(a),
      right = rowsOf(b)
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const u = left[i],
        v = right[i],
        path = 'channel.' + i
      // A version 4 curve uses contiguous records. Newly addressed
      // channels may require filling a prior gap with an identity curve.
      if (
        a.type === 'curves' &&
        !u?.length &&
        (a.values
          ? v?.length === 256 && v.every((n, j) => n === j)
          : v?.length === 2 &&
            v[0].input === 0 &&
            v[0].output === 0 &&
            v[1].input === 255 &&
            v[1].output === 255)
      )
        continue
      if (a.type === 'levels') {
        for (const [j, key] of levelKeys.entries()) {
          const scale = key === 'midtoneInput' ? 100 : 1
          if (
            Math.round((u?.[key] ?? levelDefaults[j]) * scale) !==
            Math.round((v?.[key] ?? levelDefaults[j]) * scale)
          )
            return path + '.' + key
        }
      } else if (a.values) {
        if (!sameBytes(u ?? [], v ?? [])) return path + '.map'
      } else {
        if ((u?.length || 0) !== (v?.length || 0)) return path + '.length'
        for (let j = 0; j < (u?.length || 0); j++)
          if (u[j].input !== v[j].input || u[j].output !== v[j].output) return path + '.' + j
      }
    }
    return
  }
  if (a.type === 'gradient map') return mapDifference(a, b)
  if (a.type === 'color lookup')
    for (const key of ['profile', 'lut3DFileData']) if (!sameBytes(a[key], b[key])) return key
  const left = readSettings(a, mode),
    right = readSettings(b, mode)
  for (const key of Object.keys(left ?? {})) {
    const x = left[key],
      y = right?.[key]
    if (x === y) continue
    if (
      a.type === 'channel mixer' &&
      (a.monochrome ? !key.startsWith('gray.') : mode === 'CMYK' && key.startsWith('gray.')) &&
      key !== 'monochrome'
    )
      continue
    if (key === 'colorization.hue' && x % 360 === y % 360) continue
    if (
      typeof x === 'number' &&
      Number.isFinite(y) &&
      Math.abs(x - y) <= (key === 'density' ? 0.005001 : 1e-6)
    )
      continue
    if (
      (key === 'color' || key === 'tintColor') &&
      x &&
      y &&
      [1, 3, 5].every((i) => Math.abs(parseInt(x.slice(i, i + 2), 16) - parseInt(y.slice(i, i + 2), 16)) <= 1)
    )
      continue
    return key
  }
}
