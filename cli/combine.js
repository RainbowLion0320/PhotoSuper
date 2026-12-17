import { basename } from 'node:path'
import { z } from 'zod'
import { commands } from './schema.js'
import { combineDocuments, photoMethods } from '../core/combine.js'
import { fail } from './files.js'

export function combineGuide() {
  return {
    methods: photoMethods,
    settings: z.toJSONSchema(commands.combine.shape.settings.unwrap()),
    notes: [
      'Each input has input and optional page, pdf, expect, name and ev. Input positions start at 1. Later photos go on top.',
      'Smart sources may carry hidden layers and EXIF including GPS. Load fresh paths inside the configured workspace.',
      'Leave ev blank for metadata or estimation. With ev, add one stop for twice the exposure. HDR output defaults to 32-bit linear RGB.',
      'Use dryRun first. Repeat with a fresh output and per-input expect hashes. Apply optional ops after combining.',
    ],
    examples: [
      {
        inputs: [{ input: 'left.jpg' }, { input: 'right.jpg' }],
        settings: {
          method: 'panorama',
          smart: true,
          alignment: { projection: 'cylindrical' },
          fillEdges: true,
        },
        dryRun: true,
      },
      {
        inputs: [
          { input: 'dim.tif', ev: -2 },
          { input: 'mid.tif', ev: 0 },
          { input: 'bright.tif', ev: 2 },
        ],
        settings: {
          method: 'hdr',
          depth: 16,
          hdr: { deghost: true, reference: 2, keepRadiance: true },
          tone: { toning: 'local' },
        },
        dryRun: true,
      },
    ],
  }
}
export async function combineTask(workspace, params, open) {
  const settings = params.settings || {}
  const rows = [],
    hashes = []
  let pixels = 0
  for (const item of params.inputs) {
    const { doc, inputSha256, bytes, camera, sensor } = await open(workspace, item, settings)
    pixels += doc.width * doc.height
    if (pixels > 220_000_000)
      fail('INVALID_SIZE', 'More than 220 million source pixels. Reduce input resolution or split the set.')
    hashes.push(inputSha256)
    rows.push({
      doc,
      camera,
      sensor,
      bytes,
      page: item.page,
      name: item.name ?? basename(item.input),
      ev: item.ev,
    })
  }
  const { doc, id, session } = combineDocuments(rows, settings)
  session.sources.forEach((src, i) => (src.sha256 = hashes[i]))
  return { doc, combination: { ...session, selected: id } }
}
