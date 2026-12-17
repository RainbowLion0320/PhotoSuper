// Only spatially invariant edits can become a colour transform. Detect
// clipping, active masks and isolated group boundaries before sampling.
import { zipSync } from 'fflate'
import { check } from './surface.js'
import { clamp01 } from './blend.js'
import { maskPlane, boxFor } from './planes.js'
import { hasStyles } from './styles.js'
import { gradeSamples } from './compositor.js'
import { processCodec, separatedMode } from './process-pixels.js'
import { makeColorTransform } from './tone.js'
import { writeLookup, checkLookup } from './lut-write.js'

function uniform(doc, l) {
  if (!l.mask && !l.vectorMask) return l
  let coverage
  for (let y = 0; y < doc.height; y += 512)
    for (let x = 0; x < doc.width; x += 512) {
      const b = boxFor(x, y, Math.min(doc.width - x, 512), Math.min(doc.height - y, 512))
      const plane = maskPlane(l, b)
      if (!plane) continue
      coverage ??= plane[0]
      check(
        plane.every((x) => Math.abs(x - coverage) < 1e-7),
        '「' + l.name + '」使用局部蒙版，不能存为全局查找表',
      )
    }
  return {
    ...l,
    mask: coverage === undefined || coverage === 1 ? undefined : { defaultColor: coverage * 255 },
    vectorMask: undefined,
    realMask: undefined,
  }
}
function applicable(doc, ids) {
  const chosen = ids && new Set(ids),
    items = [],
    excluded = []
  check(!ids || (ids.length > 0 && ids.length === chosen.size), '需要不重复的调整图层编号')
  function walk(layers) {
    const target = []
    for (const l of layers) {
      if (l.hidden || l.outsideClip || l.opacity === 0) continue
      const children = l.children && walk(l.children)
      if (!children?.length && (!l.adjustment || (chosen && !chosen.has(l.id)))) {
        if (!l.children) excluded.push(l.id)
        continue
      }
      const name = '「' + l.name + '」'
      check(
        !l.artboard && !l.knockout && !hasStyles(l.effects),
        name + '包含画板、挖空或样式，不能用查找表表示',
      )
      check(
        !l.clipping || (target.length && target.at(-1).adjustment),
        name + '使用内容剪贴，不能作为全局调色',
      )
      check(l.blendMode !== 'dissolve', name + '使用溶解，依赖像素位置')
      if (children) {
        check(
          l.blendMode === 'pass through' && (l.fillOpacity ?? 1) === 1 && !l.clipping,
          name + '必须使用穿透模式和 100% 填充',
        )
      } else {
        check(makeColorTransform(l.adjustment, doc), name + '当前不能计算该调整')
        items.push({ id: l.id, name: l.name, type: l.adjustment.type })
      }
      const layer = uniform(doc, l)
      target.push(children ? { ...layer, children } : layer)
    }
    return target
  }
  const layers = walk(doc.layers)
  check(!chosen || items.length === chosen.size, '所选图层不存在、不可见或不是调整图层')
  check(items.length, '请先创建可见的调整图层')
  return { layers, items, excluded }
}
export function gradeLookup(doc, options = {}) {
  check(['RGB', 'Lab', 'Grayscale', 'CMYK'].includes(doc.mode), '请先转换为 RGB、Lab、灰度或 CMYK 文档')
  const { layers, items, excluded } = applicable(doc, options.ids)
  const ink = separatedMode(doc) && processCodec(doc)
  const mode = options.format === 'icc' ? doc.mode : 'RGB'
  const native = mode !== 'RGB'
  const scale = ink?.lab ? (ink.neutral * 255) / 128 : 1
  return {
    kind: 'grade',
    mode,
    items,
    excluded,
    depth: doc.depth,
    sourceMode: doc.mode,
    title: items.map((x) => x.name).join(' + '),
    batch(values, c) {
      const n = values.length / c
      const back = new Float32Array(n * 4),
        tmp = [0, 0, 0, 0]
      if (ink) back.black = new Float32Array(n)
      for (let j = 0, p = 0, i = 0; j < n; j++, p += c, i += 4) {
        const x = values[p],
          y = values[p + 1],
          z = values[p + 2]
        back[i + 3] = 1
        if (ink && !native) {
          ink.encode(x, y, z, tmp)
          for (let k = 0; k < 3; k++) back[i + k] = 1 - tmp[k]
          back.black[j] = 1 - tmp[3]
        } else if (mode === 'CMYK') {
          back[i] = 1 - x
          back[i + 1] = 1 - y
          back[i + 2] = 1 - z
          back.black[j] = 1 - values[p + 3]
        } else if (mode === 'Lab') {
          back[i] = x
          back[i + 1] = y * scale
          back[i + 2] = z * scale
          back.black[j] = 1
        } else {
          back[i] = x
          back[i + 1] = c === 1 ? x : y
          back[i + 2] = c === 1 ? x : z
        }
      }
      gradeSamples(doc, layers, back)
      for (let j = 0, p = 0, i = 0; j < n; j++, p += c, i += 4) {
        if (ink && !native) {
          ink.decode(1 - back[i], 1 - back[i + 1], 1 - back[i + 2], 1 - back.black[j], tmp)
          for (let k = 0; k < 3; k++) values[p + k] = clamp01(tmp[k] / 255)
        } else if (mode === 'CMYK') {
          for (let k = 0; k < 3; k++) values[p + k] = 1 - back[i + k]
          values[p + 3] = 1 - back.black[j]
        } else if (mode === 'Lab') {
          values[p] = back[i]
          values[p + 1] = back[i + 1] / scale
          values[p + 2] = back[i + 2] / scale
        } else if (c === 1) values[p] = back[i]
        else {
          values[p] = back[i]
          values[p + 1] = back[i + 1]
          values[p + 2] = back[i + 2]
        }
      }
      return values
    },
  }
}
export function bakeGrade(doc, options = {}) {
  const t = gradeLookup(doc, options)
  const product = checkLookup(t, writeLookup(t, options), options)
  Object.assign(product.report, {
    items: t.items,
    excluded: t.excluded,
    sourceMode: doc.mode,
    depth: doc.depth,
  })
  return product
}

export function gradeBundle(doc, { formats, ...options }) {
  check(formats?.length && formats.length === new Set(formats).size, '请选择不同的导出格式')
  const reports = [],
    files = {}
  let length = 0
  for (const format of formats) {
    const { bytes, report } = bakeGrade(doc, { ...options, format })
    length += bytes.length
    check(length <= 192 * 1024 * 1024, '多格式导出超过 192 MiB，请拆分保存')
    files['grade.' + format] = bytes
    reports.push(report)
  }
  const extension = reports.length === 1 ? formats[0] : 'zip'
  const bytes =
    extension === 'zip' ? zipSync(files, { level: 0, mtime: new Date(2000, 0, 1) }) : Object.values(files)[0]
  return { bytes, extension, reports }
}
