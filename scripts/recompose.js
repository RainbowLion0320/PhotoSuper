// Run against local PSD/PSB directories. No source pixels or filenames leave
// this computer. Each batch runs in an isolated process to bound native memory.
import { readFileSync, statSync } from 'node:fs'
import { relative } from 'node:path'
import { runCorpus } from './corpus.js'
import { flatten, openDocument, renderDocument } from '../core/document.js'
import { compareCanvases } from '../core/difference.js'
import { previewState } from '../core/preview-source.js'
import { metadataRecords } from '../core/file-info.js'
import { xmpSoftware } from '../core/info-xmp.js'
import { shapeView } from '../core/shape-redraw.js'

// Include the same files and reference as the ordinary corpus run.
// The editor's two-way check instead isolates only the shape change.
const redraw = process.env.PHOTOSUPER_REDRAW_SHAPES === '1'

function measure(file) {
  const out = { file: relative(process.cwd(), file) }
  try {
    const stats = statSync(file)
    if (stats.size > 512 * 1024 * 1024) throw new Error('File exceeds decoder limit')
    const d = openDocument(readFileSync(file))
    const layers = flatten(d.layers)
    const tags = new Set()
    for (const l of layers) {
      tags.add(l.type)
      if (l.adjustment) tags.add('adj:' + l.adjustment.type)
      if (l.blendMode !== 'normal') tags.add('mode:' + l.blendMode)
      for (const key of [
        'clipping',
        'mask',
        'realMask',
        'vectorMask',
        'vectorFill',
        'framedGroup',
        'artboard',
        'placedLayer',
      ])
        if (l[key]) tags.add(key)
      if (l.effects)
        for (const k of Object.keys(l.effects))
          if (!['disabled', 'scale'].includes(k)) tags.add('effect:' + k)
    }
    Object.assign(out, {
      format: d.psb ? 'PSB' : 'PSD',
      mode: d.mode,
      depth: d.depth,
      editable: d.compatibility.editable,
      previewState: previewState(d),
      writer: d.versionInfo?.writerName,
      features: [...tags].sort(),
      layers: layers.length,
    })
    try {
      Object.assign(out, xmpSoftware(metadataRecords(d).get(1060)))
    } catch {
      // An incomplete resource directory need not invalidate a render.
    }
    if (!d.composite || d.versionInfo?.hasRealMergedData === false) out.skipped = 'missing merged image'
    else if (!layers.some((l) => l.source != null)) out.skipped = 'flattened file'
    else if (d.missingLayers) out.skipped = 'missing layers'
    else if (redraw) {
      const { view, shapes } = shapeView(d)
      out.shapes = shapes
      out.metrics = compareCanvases(d.composite, renderDocument(view))
    } else out.metrics = compareCanvases(d.composite, renderDocument({ ...d, recompose: true }))
  } catch (e) {
    out.error = e.message
  }
  return out
}
runCorpus(measure)
