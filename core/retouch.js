import { check, number } from './surface.js'
import { inkStroke } from './ink.js'
import { clamp01, lum } from './blend.js'
import { alphaLocked } from './layer-options.js'
import { brushSelection, repairField } from './healing.js'
import { artBrush, replacementHooks, wetHooks, patternSampler } from './paint-samples.js'
import {
  retouchKinds,
  retouchRanges,
  retouchFlags,
  retouchCanvas,
  cloneReader,
  sourceReader,
  blurredReader,
  sourceModes,
  sampleModes,
  tonalRanges,
  replacementModes,
  historyStyles,
} from './retouch-source.js'

function validate(o) {
  check(retouchKinds.includes(o.kind), '未知修饰工具')
  for (const [k, range] of Object.entries(retouchRanges)) if (o[k] != null) number(o[k], ...range)
  for (const k of retouchFlags) if (o[k] != null) check(typeof o[k] === 'boolean', '选项无效 ' + k)
  for (const [k, choices] of Object.entries({
    sample: sourceModes,
    range: tonalRanges,
    sampling: sampleModes,
    replacementMode: replacementModes,
    style: historyStyles,
  })) {
    if (o[k] != null) check(Object.hasOwn(choices, o[k]), '不支持的选项 ' + k)
  }
  if (o.method != null) check(['auto', 'texture', 'smooth'].includes(o.method), '未知修复算法')
  if (o.sourceId != null) number(o.sourceId, 0, 0xffffffff, true)
  if (o.kind === 'history' || o.kind === 'artHistory')
    check(o.sourceCanvas || o.sourceId != null, '请指定历史快照或来源图层')
}
function toneHooks(o, reader) {
  const kind = o.kind,
    range = o.range || 'midtones',
    s = o.strength ?? 0.5
  const c = [],
    smooth = []
  const local =
    kind === 'blur' || kind === 'sharpen'
      ? blurredReader(reader, o.radius ?? (kind === 'blur' ? 2.5 : 1.25))
      : null
  const preserve = (!o.sample || o.sample === 'current') && o.sourceId == null
  return {
    apply(a, i, x, y, t, write) {
      reader.pixel(x, y, c)
      if (!c[3]) return
      let r = c[0] / 255,
        g = c[1] / 255,
        b = c[2] / 255
      const y0 = lum(r, g, b)
      if (kind === 'dodge' || kind === 'burn') {
        const amount =
          range === 'shadows'
            ? (1 - y0) ** 2
            : range === 'highlights'
              ? y0 * y0
              : range === 'midtones'
                ? 4 * y0 * (1 - y0)
                : 1
        const power = 2 ** ((kind === 'burn' ? 1 : -1) * s * amount * 1.35)
        if (o.protectTones !== false) {
          const target = y0 ** power
          const f = target >= y0 ? (1 - target) / Math.max(1e-6, 1 - y0) : target / Math.max(1e-6, y0)
          r = target + f * (r - y0)
          g = target + f * (g - y0)
          b = target + f * (b - y0)
        } else {
          r = r ** power
          g = g ** power
          b = b ** power
        }
      } else if (kind === 'sponge') {
        const chroma = Math.max(r, g, b) - Math.min(r, g, b)
        const intensity = s * (o.vibrance === false ? 1 : o.saturate ? 1 - chroma : 0.5 + chroma * 0.5)
        const f = o.saturate ? 1 + intensity * 1.8 : 1 - intensity
        r = y0 + (r - y0) * f
        g = y0 + (g - y0) * f
        b = y0 + (b - y0) * f
      } else if (kind === 'redEye') {
        const max = Math.max(g, b)
        const dominant = clamp01((r - max - 0.03 - (1 - (o.pupil ?? 0.6)) * 0.15) * 6)
        if (!dominant) return
        const target = Math.min(max, (g + b) * 0.5) * (1 - s)
        r += dominant * (target - r)
        g += dominant * (target - g)
        b += dominant * (target - b)
      } else {
        local(x, y, smooth)
        if (!smooth[3]) return
        let f = kind === 'blur' ? s : -s * 2.5
        if (kind === 'sharpen' && o.protectDetail !== false) {
          const diff = Math.abs(y0 - lum(smooth[0], smooth[1], smooth[2]) / 255)
          f *= clamp01((diff - 0.004) * 55) * (0.55 + 0.45 / (1 + diff * 6))
        }
        r += f * (smooth[0] / 255 - r)
        g += f * (smooth[1] / 255 - g)
        b += f * (smooth[2] / 255 - b)
      }
      write(a, i, clamp01(r) * 255, clamp01(g) * 255, clamp01(b) * 255, t * (preserve ? 1 : c[3]), x, y)
    },
  }
}
const historyHooks = (get, locked) => {
  const c = []
  return {
    apply(a, i, x, y, t) {
      get(x, y, c)
      const old = a[i + 3] / 255
      if (locked && !old) return
      const q = locked ? old : old * (1 - t) + c[3] * t
      if (q > 0) {
        const weight = locked ? t * c[3] : (t * c[3]) / q
        for (let k = 0; k < 3; k++) a[i + k] += (c[k] - a[i + k]) * weight
      } else a[i] = a[i + 1] = a[i + 2] = 0
      if (!locked) a[i + 3] = 255 * q
    },
  }
}
function sourceHooks(doc, layer, o, reader) {
  const heal = o.kind === 'heal',
    auto = o.kind === 'spotHeal' || o.kind === 'remove'
  let get = o.kind === 'pattern' ? patternSampler(doc, o) : auto ? null : cloneReader(reader, o)
  const side =
    heal && (o.sourceId != null || o.sourceCanvas)
      ? sourceReader(
          retouchCanvas(doc, layer, { sample: o.sample || 'all', ignoreAdjustments: o.ignoreAdjustments }),
        )
      : reader
  const c = []
  return {
    complete(field) {
      if (!auto && !heal) return
      const area = brushSelection(doc, field, o.selection)
      if (!area) return
      get = repairField(doc, area, side, o, get).sample
    },
    apply(a, i, x, y, t, write) {
      if (!get) {
        write(a, i, 245, 70, 124, t * 0.54, x, y)
        return
      }
      get(x, y, c)
      if (c[3]) write(a, i, c[0], c[1], c[2], t * c[3], x, y)
    },
  }
}
export function retouchStroke(doc, l, o) {
  validate(o)
  const k = o.kind,
    source = retouchCanvas(doc, l, o)
  if (k !== 'pattern') check(source.canvas, '取样图层为空，请切换到当前及下方图层或所有图层')
  const reader = sourceReader(source)
  let hooks,
    preserve = alphaLocked(l),
    brush = o.brush
  const local = (!o.sample || o.sample === 'current') && o.sourceId == null
  switch (k) {
    case 'clone':
    case 'pattern':
    case 'heal':
    case 'spotHeal':
    case 'remove':
      hooks = sourceHooks(doc, l, o, reader)
      break
    case 'history':
      hooks = historyHooks(reader.pixel, preserve)
      break
    case 'artHistory':
      hooks = artBrush(o, reader)
      break
    case 'smudge':
    case 'mixer':
      hooks = wetHooks(o, reader)
      break
    case 'replaceColor':
    case 'backgroundErase':
      if (k === 'backgroundErase') {
        check(!preserve, '透明像素已锁定')
        brush = { ...brush, blendMode: 'clear' }
      } else preserve ||= local
      hooks = replacementHooks(o, reader)
      break
    default:
      preserve ||= local
      hooks = toneHooks(o, reader)
  }
  return inkStroke(doc, { ...o, brush }, preserve, hooks)
}
