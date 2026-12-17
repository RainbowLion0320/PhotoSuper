import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { applyOperation as edit, openDocument, saveDocument, snapshot } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { checkedTiff } from '../core/tiff-write.js'
import { byteSource, readRange } from '../core/large-source.js'
import { readWindow } from '../core/large-window.js'
import { largeIndex } from '../core/large-index.js'
import { previewCopy } from '../core/large-output.js'
import { flipLarge } from '../core/large-version.js'
import { observations } from './stack-fixture.js'
import { rawFixture } from './raw-fixture.js'
import { decodeCamera } from '../core/raw-decode.js'
import { developFrame } from '../core/raw-render.js'
import { developedDocument } from '../core/raw-record.js'

export async function headers() {
  const files = new Map()
  for (const mode of ['RGB', 'Grayscale']) {
    const prefix = mode.toLowerCase()
    function store(name, bytes) {
      const scan = scanPSD(bytes),
        ext = scan.psb ? 'psb' : 'psd'
      files.set(prefix + '-' + name + '.' + ext, bytes)
    }
    const base = observations(32, mode, 3)
    const origin = saveDocument(base)
    store('layered', origin)
    store('version', saveDocument(base, { psb: true }))
    const flat = observations(8, 'RGB', 3)
    edit(flat, { op: 'convertMode', depth: 32, mode, flatten: true })
    store('flat', saveDocument(flat))
    const copy = checkedTiff(base, {}, true).reopened
    store('tiff', saveDocument(copy))
    const low = snapshot(base)
    edit(low, { op: 'convertMode', mode, depth: 16 })
    store('lower', saveDocument(low))
    const s = scanPSD(origin)
    const legacy = Buffer.concat([origin.subarray(0, 26), Buffer.alloc(4), origin.subarray(s.resources)])
    const old = openDocument(legacy)
    assert.deepEqual(Buffer.from(saveDocument(old)), legacy)
    store('legacy-version', saveDocument(old, { psb: true }))
    edit(old, { op: 'set', id: old.layers[0].id, name: 'Renamed' })
    store('legacy-edited', saveDocument(old))
    const src = await largeIndex(byteSource(legacy))
    const win = await readWindow(src, { region: { x: 2, y: 3, width: 77, height: 61 } })
    store('window', win.bytes)
    const scalar = await readWindow(src, { channel: 0, region: { x: 6, y: 8, width: 41, height: 40 } })
    store('channel', scalar.bytes)
    for (const [label, convert] of [
      ['preview', previewCopy],
      ['stream-version', flipLarge],
    ]) {
      const { output } = await convert(src)
      store(label, await readRange(output, 0, output.size))
    }
  }
  const src = { filename: 'synthetic.dng', bytes: rawFixture() }
  const settings = {
    tone: 'linear',
    depth: 32,
    profile: 'rec2020',
    exposure: 0.75,
    embedOriginal: true,
    resolution: 240,
  }
  const pixels = developFrame(await decodeCamera(src.bytes, settings), settings)
  const parent = developedDocument(pixels, settings, src)
  files.set('camera-child.psb', parent.assets[0].data)
  files.set('camera-parent.psd', saveDocument(parent))
  return files
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  const files = await headers()
  mkdirSync(dir, { recursive: true })
  for (const [name, bytes] of files) writeFileSync(join(dir, name), bytes, { flag: 'wx' })
  console.log(files.size + ' generated documents')
}
