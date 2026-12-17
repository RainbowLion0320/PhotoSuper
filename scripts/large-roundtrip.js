// Compare against the normal in-memory editor on fixtures small enough
// for both. Run with PHOTOSUPER_VERIFY_DIR for independent verification.
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { runCorpus } from './corpus.js'
import { openDocument, applyOperation } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { flipLarge } from '../core/large-version.js'
import { convertVersion } from '../core/psd-version.js'
import { largeIndex } from '../core/large-index.js'
import { byteSource } from '../core/large-source.js'
import { windowTarget, readWindow } from '../core/large-window.js'
import { renameLarge } from '../core/large-records.js'
import { returnWindow } from '../core/large-edit.js'
import { originalPlane } from '../core/channels.js'
import { readPlane } from '../core/channel-bytes.js'
import { colorCount } from '../core/merged.js'
import { layerBytes } from '../core/pixel-preservation.js'

async function measure(file) {
  const row = { file: relative(process.cwd(), file), read: 0, layers: 0, masks: 0, real: 0 }
  try {
    if (statSync(file).size > 512 * 1024 * 1024) throw Error('file too large')
    const b = readFileSync(file)
    const key = createHash('sha256').update(file).digest('hex').slice(0, 24)
    const s = await largeIndex(byteSource(b)),
      a = scanPSD(b)
    const save = async (label, source) => {
      row[label] = key + label + (s.psb ? '.psb' : '.psd')
      const bytes = await source.read(0, source.size)
      if (process.env.PHOTOSUPER_VERIFY_DIR)
        writeFileSync(join(process.env.PHOTOSUPER_VERIFY_DIR, row[label]), bytes, { flag: 'wx' })
      return bytes
    }
    for (const k of [
      'mode',
      'width',
      'height',
      'depth',
      'channels',
      'recordStart',
      'recordEnd',
      'infoEnd',
      'layerMask',
      'composite',
    ])
      assert.equal(s[k], a[k], k)
    assert.equal(s.hasMergedAlpha, a.hasMergedAlpha || s.inferredAlpha)
    assert.deepEqual(a.globalBlocks, s.globalBlocks)
    assert.equal(a.records.length, s.records.length)
    const { output, index } = await flipLarge(s)
    assert.ok(
      Buffer.from(convertVersion(b, !a.psb)).equals(await output.read(0, output.size)),
      'conversion differs',
    )
    const back = (await flipLarge(index)).output
    row.identity = b.equals(await back.read(0, back.size))
    row.count = a.records.length
    row.noComposite = !!s.noComposite
    for (const [i, r] of s.records.entries()) {
      assert.deepEqual(a.records[i].channels, r.channels)
      assert.equal(a.records[i].name, r.name)
      if (r.divider) continue
      for (const u of [0, -2, -3]) {
        if (!r.channels.some((c) => c.id === u && c.length > 2)) continue
        const settings = { layer: i, ...(u ? { mask: u === -2 ? 'user' : 'real' } : {}) }
        const { width, height } = windowTarget(s, settings)
        if (!width || !height) continue
        const x = Math.floor(width / 2),
          y = Math.floor(height / 2)
        settings.region = { x, y, width: Math.min(9, width - x), height: Math.min(5, height - y) }
        const { bytes } = await readWindow(s, settings)
        const out = scanPSD(bytes),
          p = out.records[0]
        for (const c of r.channels) {
          if (c.length <= 2 || (u ? c.id !== u : c.id < -1 || c.id >= colorCount(s.mode))) continue
          const values = readPlane(layerBytes(b, c, width, height, s.depth, s.psb), s.depth, width, height)
          const dst = p
            ? readPlane(
                layerBytes(
                  bytes,
                  p.channels.find((v) => v.id === c.id),
                  out.width,
                  out.height,
                  s.depth,
                  false,
                ),
                s.depth,
                out.width,
                out.height,
              )
            : originalPlane(bytes, out, 0)
          for (let j = 0; j < out.height; j++)
            for (let k = 0; k < out.width; k++)
              assert.equal(dst[j * out.width + k], values[(y + j) * width + x + k])
          row.read++
        }
        row[u === -2 ? 'masks' : u === -3 ? 'real' : 'layers']++
      }
    }
    const top = s.records.find((r) => r.divider !== 3)
    if (top) {
      const changed = await renameLarge(s, top.index, '大文档 ✦')
      row.target = top.index
      const saved = await save('renamed', changed.output)
      assert.equal(scanPSD(saved).records[top.index].name, '大文档 ✦')
    }
    if (!s.noComposite) {
      const w = Math.min(19, s.width),
        h = Math.min(13, s.height),
        x = Math.floor((s.width - w) / 2),
        y = Math.floor((s.height - h) / 2)
      row.region = { x, y, width: w, height: h }
      const crop = await readWindow(s, { region: row.region })
      const d = openDocument(crop.bytes)
      const t = scanPSD(crop.bytes)
      for (let i = 0; i < s.channels; i++) {
        const plane = originalPlane(b, a, i),
          pixels = originalPlane(crop.bytes, t, i)
        for (let j = 0; j < h; j++)
          for (let k = 0; k < w; k++) assert.equal(pixels[j * w + k], plane[(y + j) * a.width + x + k])
        row.read++
      }
      const box = { x: 0, y: 0, width: Math.min(6, w), height: Math.min(7, h) }
      if (d.fixedChannels)
        applyOperation(d, { op: 'fill', id: d.layers[0].id, color: '#397ef4', selection: box })
      else applyOperation(d, { op: 'rect', name: '区域测试', color: '#397ef4', ...box })
      const result = await returnWindow(s, crop, d, { wrap: true })
      Object.assign(row, {
        changed: result.changed,
        rows: result.rows,
        kind: result.kind,
        added: result.added,
        wrapped: result.wrapped,
      })
      const bytes = await save('edited', result.output)
      const re = openDocument(bytes)
      assert.ok(re.compatibility.editable, re.compatibility.warnings.join(','))
      assert.equal(re.width, a.width)
      if (result.added) assert.equal(re.layers.at(-1).placedLayer.transform[0], x)
    }
    row.ok = true
  } catch (e) {
    row.error = e.message
    row.where = e.stack?.split('\n').slice(1, 3)
  }
  return row
}
runCorpus(measure)
