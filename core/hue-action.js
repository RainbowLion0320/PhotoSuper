// Resolve batch actions in the source image's own hue space. The PSD gets
// ordinary per-range fields, so another editor needs no detector or sidecar.
import { dominantColors, sampleHue } from './hue-analysis.js'
import { check, number } from './surface.js'
import {
  defaultRange,
  hueZones,
  nearestRange,
  rangeSettings,
  settingsRange,
  targetRange,
} from './hue-range.js'
const fields = ['hue', 'saturation', 'lightness']
function amount(settings, zone, target) {
  let changed = false
  for (const k of fields) {
    const v = target[k],
      lim = k === 'hue' ? 180 : 100
    if (v === undefined) continue
    settings[zone + '.' + k] = number(v, -lim, lim, true)
    changed = true
  }
  check(changed, '请指定色相、饱和度或明度')
}
export function matchHues(doc, o) {
  check(['RGB', 'Lab', 'CMYK'].includes(doc.mode), '主色取样需要 RGB、Lab 或 CMYK 文档')
  const settings = { colorize: false }
  if (o.method === 'sample') {
    const { hue } = sampleHue(doc, o.x, o.y, o.radius)
    check(hue != null, '取样为中性色，请换一个位置')
    const zone = nearestRange({}, hue)
    Object.assign(settings, rangeSettings(zone, targetRange(settingsRange({}, zone), hue)))
    amount(settings, zone, o)
  } else {
    check(
      o.method === 'dominant' && Array.isArray(o.targets) && o.targets.length && o.targets.length <= 6,
      '按主色调整需要 1 到 6 个目标',
    )
    const ranks = new Set()
    const result = dominantColors(doc)
    for (const target of o.targets) {
      const rank = number(target?.rank, 1, 6, true)
      check(!ranks.has(rank), '主色序号重复')
      ranks.add(rank)
      const entry = result.colors[rank - 1]
      if (!entry && target.hue === 0 && target.saturation === 0 && target.lightness === 0) continue
      check(entry, '图像中没有第 ' + rank + ' 个主色')
      Object.assign(settings, rangeSettings(entry.zone, entry.range))
      amount(settings, entry.zone, target)
    }
  }
  return settings
}
// Return a recordable recipe only when a fresh layer can be reproduced
// exactly. Manual handle edits and global grades remain explicit settings.
export function matchRecipe(colors, values) {
  if (!colors.length || values.colorize || fields.some((k) => values['master.' + k])) return
  if (fields.some((k, i) => values['colorization.' + k] !== [200, 25, 0][i])) return
  const targets = []
  for (const [i, zone] of hueZones.entries()) {
    const rank = colors.findIndex((e) => e.zone === zone) + 1
    const range = settingsRange(values, zone)
    const changed = fields.some((k) => values[zone + '.' + k])
    const same = defaultRange(i).every((x, j) => x === range[j])
    if (!changed && same) continue
    if (!rank || colors[rank - 1].range.some((x, j) => x !== range[j])) return
    targets.push({ rank, ...Object.fromEntries(fields.map((k) => [k, values[zone + '.' + k]])) })
  }
  if (!targets.some((t) => fields.some((k) => t[k]))) return
  return { method: 'dominant', targets: targets.sort((a, b) => a.rank - b.rank) }
}
