// The master switch, placeholder slots and list order are part of the
// editability contract even when two layers happen to render identically.
import { effectKeys } from './styles.js'

function mismatch(a, b, path, eps = 1e-7) {
  if (a === b || a === undefined) return
  if (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= eps) return
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return path
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return path + '.length'
    for (let i = 0; i < a.length; i++) {
      const diff = mismatch(a[i], b[i], path + '.' + i, eps)
      if (diff) return diff
    }
  } else
    for (const key of Object.keys(a)) {
      if (key === 'type' && a.type === 'user' && !b.type) continue
      if (key === 'enabled' && a.enabled === true && b.enabled === undefined) continue
      const units = ['location', 'smoothness', 'roughness'].includes(key)
        ? 4096
        : ['midpoint', 'max', 'min'].includes(key)
          ? 100
          : 0
      const diff = mismatch(a[key], b[key], path + '.' + key, units ? 0.50001 / units : 1e-7)
      if (diff) return diff
    }
}
export function styleDifference(a, b) {
  if (!a || !b) return !!a !== !!b ? 'effects' : undefined
  if (!!a.disabled !== !!b.disabled) return 'effects.disabled'
  if (Math.abs((a.scale ?? 1) - (b.scale ?? 1)) > 1e-7) return 'effects.scale'
  for (const key of effectKeys) {
    if (!!a[key] !== !!b[key]) return 'effects.' + key
    const diff = mismatch(a[key], b[key], 'effects.' + key)
    if (diff) return diff
  }
}
