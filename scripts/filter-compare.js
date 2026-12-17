// Compare visible output using native filter input data and the rendered
// layer from the same file. No embedded merged image or original asset is
// consulted for the primary metric. Report an optional legacy registration
// against the original layer separately. Emit explicit exclusions for unavailable inputs or plug-ins.
import { readFileSync, statSync } from 'node:fs'
import { relative } from 'node:path'
import { runCorpus } from './corpus.js'
import { openDocument, flatten, surface } from '../core/document.js'
import { applyLiveFilters, registeredDots } from '../core/smart-filter.js'
import { filterSource } from '../core/filter-resources.js'
import { compareCanvases } from '../core/difference.js'

function measure(file) {
  const result = { file: relative(process.cwd(), file), layers: [] }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('File exceeds decoder limit')
    const doc = openDocument(readFileSync(file))
    const view = (layer) => {
      const canvas = surface(doc.width, doc.height)
      canvas.getContext('2d').drawImage(layer.canvas, layer.left, layer.top)
      return canvas
    }
    result.writer = doc.versionInfo?.writerName
    result.depth = doc.depth
    result.mode = doc.mode
    for (const l of flatten(doc.layers)) {
      const filter = l.placedLayer?.filter
      if (!filter) continue
      const row = {
        id: l.id,
        filters: filter.list.filter((f) => f.enabled !== false && f.opacity !== 0).map((f) => f.type),
        masked: !!l.filterPixels,
      }
      result.layers.push(row)
      if (!filter.enabled || !row.filters.length) row.skipped = 'disabled'
      else if (!l.filterInput || !l.canvas) row.skipped = 'missing filter input or output'
      else
        try {
          const input = filterSource(doc, l.filterInput)
          const after = applyLiveFilters(doc, input, filter, l, { align: false })
          row.metrics = compareCanvases(view(l), view(after))
          const registration = registeredDots(
            doc,
            l,
            filter.list.filter((f) => f.enabled !== false && f.opacity !== 0).at(-1),
          )
          if (registration) {
            const { anchors, choices } = registration
            const aligned = applyLiveFilters(doc, input, filter, l)
            row.registration = { anchors, choices, metrics: compareCanvases(view(l), view(aligned)) }
          }
        } catch (error) {
          if (error.useCache) row.skipped = error.message
          else row.error = error.message
        }
    }
  } catch (error) {
    result.error = error.message
  }
  return result
}
runCorpus(measure)
