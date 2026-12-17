import { readFileSync, writeFileSync } from 'node:fs'
import { relative, join } from 'node:path'
import { createHash } from 'node:crypto'
import { ok, strictEqual } from 'node:assert'
import { openDocument, applyOperation, flatten, saveDocument, snapshot } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { describeTimeline, describeClip } from '../core/timeline.js'
import { scanPSD } from '../core/preserve.js'
import { metadataEntries, descriptorRows } from '../core/layer-metadata.js'
import { readDescriptor } from '../core/descriptor-bytes.js'
import { resources } from '../core/resources.js'
import { runCorpus } from './corpus.js'
const out = process.env.PHOTOSUPER_VERIFY_DIR
function measure(file) {
  const result = { file: relative(process.cwd(), file), checks: [] }
  try {
    const src = readFileSync(file)
    const d = openDocument(src)
    if (d.fixedChannels || d.frameMode) {
      result[d.fixedChannels ? 'fixed' : 'frames'] = true
      return result
    }
    const old = scanPSD(src),
      prior = !!d.videoMode
    result.existing = prior
    const prefix = createHash('sha256').update(file).digest('hex').slice(0, 22)
    const action = (s, o) => applyOperation(s, { op: 'timeline', ...o })
    function store(doc, key) {
      const b = saveDocument(doc),
        after = verifySaved(doc, b)
      const filename = prefix + '-' + key + (doc.psb ? '.psb' : '.psd')
      const layers = flatten(after.layers).map((l) => [
        l.source,
        l.id,
        l.left,
        l.top,
        Math.round(l.opacity * 255),
        describeClip(l),
      ])
      if (out) writeFileSync(join(out, filename), b, { flag: 'wx' })
      result.checks.push({ filename, layers, timeline: describeTimeline(after) })
      return b
    }
    if (prior) {
      for (const time of [0, 0.2]) {
        const copy = snapshot(d)
        action(copy, { action: 'seek', time })
        const l = flatten(copy.layers).find((t) =>
          t.timeline?.tracks?.some((t) => t.type === 'sheetTransform'),
        )
        if (l && time === 0.2)
          action(copy, { action: 'key', kind: 'transform', id: l.id, time: 0.4, rotation: 5, x: 240 })
        action(copy, { action: 'key', kind: 'globalLighting', time: 0.1, angle: 144, altitude: 28 })
        const b = store(copy, 'seek' + time)
        const audio = (bytes) =>
          readDescriptor(resources(bytes, scanPSD(bytes)).find((r) => r.id === 1075).payload).at(
            'audioClipGroupList',
          )?.bytes
        const a = audio(src)
        if (a) ok(a.equals(audio(b)), 'audio descriptor was changed')
      }
    } else action(d, { action: 'create', fps: 24, duration: 2, repeats: 2 })
    action(d, { action: 'settings', workIn: 0, workOut: 0.4 })
    action(d, {
      action: 'onion',
      enabled: true,
      before: 2,
      after: 1,
      mode: 'difference',
      minOpacity: 0.2,
      maxOpacity: 0.5,
    })
    action(d, { action: 'addAudio', duration: 0.4, linkPath: 'track.wav', start: 0.1, level: 0.75 })
    if (!prior) {
      const layer = flatten(d.layers).find((t) => !t.locked)
      if (layer) {
        action(d, { action: 'key', id: layer.id, kind: 'opacity', time: 0 })
        action(d, {
          action: 'key',
          id: layer.id,
          kind: 'opacity',
          time: 1,
          value: 0.345,
          interpolation: 'hold',
        })
      }
    }
    const b = store(d, 'record'),
      scan = scanPSD(b)
    if (old.records.length) {
      strictEqual(old.records.length, scan.records.length)
      ok(src.subarray(old.composite).equals(b.subarray(scan.composite)), 'changed composite')
      for (const [i, r] of old.records.entries()) {
        const next = scan.records[i]
        ok(
          src.subarray(r.dataStart, r.dataEnd).equals(b.subarray(next.dataStart, next.dataEnd)),
          'changed channels',
        )
        const rows = (bytes, rec) =>
          metadataEntries(
            bytes,
            rec.blocks.find((t) => t.key === 'shmd'),
          )
        const before = rows(src, r),
          after = rows(b, next)
        for (const item of before)
          ok(
            after.some((v) => item.raw.equals(v.raw)),
            'changed metadata ' + item.key,
          )
      }
    }
    if (prior) {
      const audio = (bytes) => {
        const f = readDescriptor(resources(bytes, scanPSD(bytes)).find((r) => r.id === 1075).payload)
          .at('audioClipGroupList')
          ?.child?.at('audioClipGroupList')
        return f
          ? descriptorRows(f).flatMap((g) => descriptorRows(g.d.at('audioClipList')).map((c) => c.raw))
          : []
      }
      const before = audio(src),
        next = audio(b)
      ok(
        before.every((x) => next.some((v) => x.equals(v))),
        'pre-existing audio clip changed',
      )
      strictEqual(next.length, before.length + 1)
    }
    result.ok = true
  } catch (e) {
    result.error = e.message.slice(0, 300)
  }
  return result
}
runCorpus(measure)
