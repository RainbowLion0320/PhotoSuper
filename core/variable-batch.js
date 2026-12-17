import { documentBatch } from './action-batch.js'
import { applyOperation, snapshot } from './document.js'
import { matchMaterial, variableFiles } from './variable-image.js'
import { photoCanvas } from './photo-sources.js'
import { sourceProfile } from './color-view.js'
import { profileOf } from './color-profile.js'
import { check } from './surface.js'

import { fitSettings } from './variable-fit.js'
import { dataPolicies } from './variable-table.js'
export function variableCanvas(d, source) {
  return photoCanvas(source, d.depth, d.mode === 'RGB' ? sourceProfile(d) : profileOf('srgb'))
}
export function pickSets(d, names) {
  const sets = d.variables?.sets
  check(sets?.length, '请先建立数据组')
  if (names == null) return sets
  check(names.length && names.length === new Set(names).size, '数据组列表为空或重名')
  return names.map((name) => {
    const s = sets.find((x) => x.name === name)
    check(s, '找不到数据组 · ' + name)
    return s
  })
}
// The only keys looked up here are explicit input aliases, never resolved
// filesystem paths. Restrict retained decoded inputs to a small working set.
export function dataMaterials(d, available, load) {
  const files = d.variables ? variableFiles(d.variables, d.variables.sets) : []
  const inputs = matchMaterial(files, available)
  const cache = new Map()
  let count = 0
  function source(keys) {
    return keys.filter((k) => !inputs.has(k))
  }
  return {
    missing(sets) {
      return source(variableFiles(d.variables, sets))
    },
    async resolve(row) {
      const keys = variableFiles(d.variables, [row])
      const missing = source(keys)
      check(!missing.length, '缺少图片 · ' + missing.slice(0, 4).join('、'))
      const assets = new Map()
      let pixels = 0
      for (const k of keys) {
        const value = inputs.get(k)
        let canvas = cache.get(value)
        if (!canvas) {
          canvas = await load(value)
          const n = canvas.width * canvas.height
          while (count + n > 16e6 && cache.size) {
            const [key, old] = cache.entries().next().value
            count -= old.width * old.height
            cache.delete(key)
          }
          if (n <= 16e6) {
            cache.set(value, canvas)
            count += n
          }
        }
        pixels += canvas.width * canvas.height
        check(pixels <= 100e6, '单组图片超过一亿像素')
        assets.set(k, canvas)
      }
      return assets
    },
  }
}
export async function variableVariant(d, row, material, policy = 'current', options, notes = []) {
  check(dataPolicies.includes(policy), '请选择输出中要保留的数据组')
  const next = snapshot(d)
  const variableAssets = await material.resolve(row)
  const variableFit = options ? fitSettings(d.variables.bindings, options) : undefined
  applyOperation(
    next,
    { op: 'dataSet', action: 'apply', name: row.name },
    { variableAssets, variableFit, notes },
  )
  if (policy === 'none') applyOperation(next, { op: 'variable', action: 'clear' })
  else if (policy === 'current') {
    next.variables = { ...next.variables, sets: [row] }
    next.variableDataPath = ''
    next.variableChanges = { ...next.variableChanges, sets: true }
    next.dirty = true
  }
  return next
}
export async function variableBatch(d, options, { material, progress, encode }) {
  const rows = pickSets(d, options.sets)
  const missing = material.missing(rows)
  check(!missing.length, '缺少图片 · ' + missing.slice(0, 4).join('、'))
  const batch = await documentBatch(
    '数据组',
    rows,
    { ...options, keep: options.keep || 'current' },
    {
      load: () => ({ doc: d, inputSha256: options.inputSha256 }),
      encode,
      progress,
      build: async (copy, row) => {
        const textLayout = []
        const edited = await variableVariant(copy, row, material, options.keep, options, textLayout)
        return { edited, steps: 1, textLayout }
      },
    },
  )
  return batch
}
