import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readPsd, writePsd, initializeCanvas } from 'ag-psd'
import { createCanvas, ImageData } from '@napi-rs/canvas'
import { scanPSD, preservePSD } from '../core/preserve.js'
import { openDocument, applyOperation, saveDocument } from '../core/document.js'

initializeCanvas(createCanvas, (w, h) => new ImageData(w, h))
const bytes = (b) => new Uint8Array(b)
const asPlan = (...entries) => entries.map(([source, ...fields]) => ({ source, fields }))
const read = (b) => readPsd(b, { useImageData: true, skipThumbnail: true })
const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength)
const pixels = (color, w = 3, h = 2) => {
  const c = createCanvas(w, h)
  const g = c.getContext('2d')
  g.fillStyle = color
  g.fillRect(0, 0, w, h)
  return c
}
const make = (children, opts = {}) =>
  bytes(
    writePsd(
      {
        width: 3,
        height: 2,
        children,
        canvas: pixels('#123456'),
        ...opts,
      },
      { noBackground: true },
    ),
  )
const layer = (name = '背景', id = 9, opts = {}) => ({ name, id, canvas: pixels('#243648'), ...opts })
const text = (s) =>
  layer('文字', 7, {
    text: { text: s, transform: [1, 0, 0, 1, 0, 0], style: { font: { name: 'ArialMT' }, fontSize: 12 } },
  })
function globalBlock(input, key) {
  const scan = scanPSD(input)
  const data = Buffer.from('8BIM' + key + '\0\0\0\x08' + '8BIMTySh', 'latin1')
  const result = Buffer.concat([input.subarray(0, scan.composite), data, input.subarray(scan.composite)])
  result.writeUInt32BE(scan.composite - scan.info + data.length, scan.layerMask)
  return result
}
function channel(b, id) {
  const c = scanPSD(b).records[0].channels.find((c) => c.id === id)
  return b.subarray(c.start, c.end)
}

// Both a nonzero Buffer offset and an embedded fake 8BIM signature make
// offset/substring-based implementations fail this test.
test('PSD no-op and Unicode rename preserve opaque tags, resources, original merged image and channels', () => {
  const input = globalBlock(make([layer('old', 9, { layerColor: 'red' }), layer('second', 22)]), 'Xtra')
  const source = Buffer.concat([Buffer.alloc(23), input]).subarray(23)
  const before = scanPSD(source)
  const custom = before.records[0].blocks.find((b) => b.key === 'lclr')
  source.write('Abcd', custom.start + 4)
  source.write('8BIMTySh', custom.data)
  const snapshot = bytes(source)
  const fresh = make([layer('标题 👁️ x 2'), layer('ignored')], { canvas: pixels('#1234') })
  assert.deepEqual(preservePSD(source, fresh, asPlan([0], [1])), snapshot)
  const out = preservePSD(source, fresh, asPlan([0, 'name'], [1]))
  const after = scanPSD(out)
  assert.deepEqual(bytes(source), snapshot)
  assert.equal(after.records[0].name, '标题 👁️ x 2')
  assert.equal(after.records[1].name, 'second')
  assert.deepEqual(after.globalKeys, ['Xtra'])
  assert.deepEqual(after.records[0].keys, scanPSD(snapshot).records[0].keys)
  const custom2 = after.records[0].blocks.find((b) => b.key === 'Abcd')
  assert.deepEqual(out.slice(custom2.start, custom2.end), snapshot.slice(custom.start, custom.end))
  assert.deepEqual(out.slice(0, after.layerMask), snapshot.slice(0, before.layerMask))
  assert.deepEqual(out.slice(after.global), snapshot.slice(before.global))
  for (let i = 0; i < 2; ++i) {
    const a = before.records[i],
      b = after.records[i]
    assert.deepEqual(out.slice(b.dataStart, b.dataEnd), snapshot.slice(a.dataStart, a.dataEnd))
    if (i === 1) assert.deepEqual(out.slice(b.start, b.end), snapshot.slice(a.start, a.end))
  }
})

test('PSD blend, visibility, opacity and position patches leave other flags and layer payloads untouched', () => {
  const a = make([layer('original', 6, { clipping: true, transparencyProtected: true, effectsOpen: true })])
  const b = make(
    [layer('ignored', 1, { opacity: 0.7, hidden: true, blendMode: 'screen', left: -4, top: 3 })],
    { canvas: pixels('rgba(8, 4, 2, 0.5)') },
  )
  const out = preservePSD(a, b, asPlan([0, 'hidden', 'opacity', 'position', 'blendMode']))
  const doc = scanPSD(out)
  assert.equal(doc.channels, 4)
  assert.equal(doc.hasMergedAlpha, true)
  const l = read(out).children[0]
  assert.equal(l.id, 6)
  assert.equal(l.name, 'original')
  assert.equal(l.clipping, true)
  assert.equal(l.transparencyProtected, true)
  assert.equal(l.effectsOpen, true)
  assert.equal(l.hidden, true)
  assert.equal(l.opacity, 179 / 255)
  assert.equal(l.blendMode, 'screen')
  assert.equal(l.left, -4)
  assert.equal(l.top, 3)
  assert.deepEqual(out.slice(doc.composite), b.slice(scanPSD(b).composite))
  assert.deepEqual(channel(out, 0), channel(a, 0))
  const opaque = preservePSD(out, a, asPlan([0, 'hidden']))
  assert.equal(scanPSD(opaque).channels, 3)
  assert.equal(scanPSD(opaque).hasMergedAlpha, false)
})

test('color edits never replace mask bytes, mask edits never replace color bytes', () => {
  const a = make([layer('A', 1, { mask: { left: 3, top: -2, canvas: pixels('#333333', 2, 1) } })])
  const b = make([
    layer('B', 1, { mask: { left: -2, top: 2, canvas: pixels('#aaaaaa') }, canvas: pixels('#ffeedd', 2, 2) }),
  ])
  const edited = preservePSD(a, b, asPlan([0, 'pixels']))
  assert.deepEqual(channel(edited, -2), channel(a, -2))
  assert.deepEqual(channel(edited, 1), channel(b, 1))
  assert.equal(read(edited).children[0].mask.left, 3)
  assert.equal(read(edited).children[0].imageData.width, 2)
  const masked = preservePSD(a, b, asPlan([0, 'mask']))
  assert.deepEqual(channel(masked, -2), channel(b, -2))
  assert.deepEqual(channel(masked, 1), channel(a, 1))
  assert.equal(read(masked).children[0].mask.left, -2)
  assert.equal(read(masked).children[0].imageData.width, 3)
  const removed = preservePSD(masked, make([layer()]), asPlan([0, 'mask']))
  assert.equal(read(removed).children[0].mask, undefined)
  assert.throws(() => preservePSD(a, b, asPlan([0, 'position'])), /尺寸/)
})

test('folders include the bounding divider and keep original child record order and pass-through mode', () => {
  const a = make([{ id: 41, name: 'G', blendMode: 'pass through', children: [layer()] }])
  const b = make([{ id: 41, name: 'group', blendMode: 'multiply', children: [layer()] }])
  assert.deepEqual(
    scanPSD(a).records.map((r) => r.divider),
    [3, 0, 1],
  )
  const out = preservePSD(a, b, asPlan([0], [1], [2, 'blendMode', 'name']))
  const group = read(out).children[0]
  assert.equal(group.blendMode, 'multiply')
  assert.equal(group.name, 'group')
  assert.equal(group.children[0].id, 9)
  const restored = preservePSD(out, a, asPlan([0], [1], [2, 'blendMode']))
  assert.equal(read(restored).children[0].blendMode, 'pass through')
  assert.throws(() => preservePSD(a, b, asPlan([1], [0], [2])), /标记/)
})

test('reordering, inserting and removing layers remaps links, selection and target index', () => {
  const a = make(
    [
      layer('A', 5, { linkGroup: 27 }),
      layer('B', 8, { linkGroup: 23, linkGroupEnabled: false }),
      layer('C', 22),
    ],
    { imageResources: { layerSelectionIds: [5, 8, 22], layerState: 1 } },
  )
  const b = make([layer('B', 8), layer('new', 2), layer('A', 5)])
  const out = preservePSD(a, b, asPlan([1], [null], [0]))
  const d = read(out)
  assert.deepEqual(
    d.children.map((l) => l.id),
    [8, 2, 5],
  )
  assert.deepEqual(
    d.children.map((l) => l.linkGroup),
    [23, 0, 27],
  )
  assert.deepEqual(
    d.children.map((l) => l.linkGroupEnabled),
    [false, true, true],
  )
  assert.equal(d.imageResources.layerState, 0)
  assert.deepEqual(d.imageResources.layerSelectionIds, [5, 8])
  assert.throws(() => preservePSD(a, b, asPlan([1], [0], [0])), /重复/)
  assert.throws(() => preservePSD(a, b, asPlan([null], [null], [0])), /ID 重复/)
})

test('changing TySh keeps text live and blocks unsafe rewrites of shared Txt2 data', () => {
  const a = make([text('before')])
  const b = make([text('修改后')])
  const out = preservePSD(a, b, asPlan([0, 'text']))
  assert.equal(read(out).children[0].text.text, '修改后')
  const cached = globalBlock(a, 'Txt2')
  assert.throws(() => preservePSD(cached, b, asPlan([0, 'text'])), /Txt2/)
  assert.throws(() => preservePSD(cached, make([layer('other', 4)]), asPlan([null])), /Txt2/)
  assert.throws(() => preservePSD(a, b, asPlan([0, 'pixels'])), /文字/)
  assert.deepEqual(scanPSD(preservePSD(cached, b, asPlan([0, 'name']))).globalKeys, ['Txt2'])
})

test('truncated sections, overflow, extra channels, PSB and invalid plans fail closed', () => {
  const a = make([layer()])
  const doc = scanPSD(a)
  assert.throws(() => scanPSD(a.subarray(0, doc.composite - 1)), /截断|越界/)
  for (const offset of [
    26,
    doc.resources,
    doc.layerMask,
    doc.info,
    doc.records[0].blend + 12,
    doc.records[0].mask,
    doc.records[0].start + 20,
  ]) {
    const corrupt = a.slice()
    view(corrupt).setUint32(offset, 0xffffffff)
    assert.throws(() => scanPSD(corrupt), /越界/)
  }
  const spot = a.slice()
  view(spot).setUint16(12, 5)
  assert.throws(() => preservePSD(spot, a, asPlan([0, 'opacity'])), /专色/)
  const deep = a.slice()
  view(deep).setUint16(22, 16)
  assert.throws(() => preservePSD(deep, a, asPlan([0])), /RGB/)
  const psb = a.slice()
  psb[5] = 2
  assert.throws(() => scanPSD(psb), /PSB/)
  assert.throws(() => preservePSD(a, a, []), /数量/)
  assert.throws(() => preservePSD(a, a, asPlan([0, 'unsupported'])), /未支持/)
  assert.throws(() => preservePSD(a, a, asPlan([1])), /越界/)
})

test('only visual saves mark a freshly rendered composite as available to external readers', () => {
  const versionInfo = { hasRealMergedData: false, writerName: 'Writer', readerName: 'Reader', fileVersion: 1 }
  const a = make([layer('A')], { imageResources: { versionInfo } })
  const b = make([layer('B', 9, { hidden: true })])
  assert.deepEqual(read(preservePSD(a, b, asPlan([0, 'name']))).imageResources.versionInfo, versionInfo)
  assert.deepEqual(read(preservePSD(a, b, asPlan([0, 'hidden']))).imageResources.versionInfo, {
    ...versionInfo,
    hasRealMergedData: true,
  })
})

// Optional end-to-end run through the same document model as the desktop and CLI.
const corpus = process.env.PHOTOSUPER_PSD_FIXTURES
const python = process.env.PHOTOSUPER_PSD_PYTHON
if (corpus)
  test('optional PSD corpus preserves channel payloads across rename and layer addition', (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'photosuper-verify-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    let scanned = 0,
      checked = 0
    for (const f of readdirSync(corpus)) {
      const path = join(corpus, f)
      if (!/^[^.].*\.psd$/i.test(f) || !statSync(path).isFile() || statSync(path).size >= 220000) continue
      const original = readFileSync(path)
      const doc = scanPSD(original)
      scanned++
      if (doc.mode !== 3 || doc.depth !== 8 || !doc.records.length) continue
      assert.ok(doc.width * doc.height <= 40000000)
      const model = openDocument(original)
      const target = model.layers.at(-1)
      const index = target.source
      applyOperation(model, { op: 'set', id: target.id, name: '修改 🎨' })
      for (const op of ['rename', 'add']) {
        if (op === 'add') {
          applyOperation(model, {
            op: 'rect',
            name: 'added',
            x: 0,
            y: 0,
            width: 2,
            height: 2,
            color: '#aabbcc',
          })
        }
        const out = saveDocument(model)
        const reopened = openDocument(out)
        assert.equal(reopened.layers.at(-1).name, op === 'rename' ? '修改 🎨' : 'added', f)
        const result = scanPSD(out)
        assert.equal(result.records[index].name, '修改 🎨', f)
        assert.equal(result.records.length, doc.records.length + Number(op === 'add'), f)
        assert.deepEqual(
          bytes(original.subarray(doc.global, doc.composite)),
          out.subarray(result.global, result.composite),
          f,
        )
        if (op === 'rename')
          assert.deepEqual(bytes(original.subarray(doc.composite)), out.subarray(result.composite), f)
        for (const [i, a] of doc.records.entries()) {
          const b = result.records[i]
          assert.equal(a.id, b.id, f)
          assert.deepEqual(
            bytes(original.subarray(a.dataStart, a.dataEnd)),
            out.subarray(b.dataStart, b.dataEnd),
            f,
          )
          if (i !== index)
            assert.deepEqual(bytes(original.subarray(a.start, a.end)), out.subarray(b.start, b.end), f)
        }
        if (python) writeFileSync(join(dir, op + '-' + f), out)
      }
      checked++
    }
    t.diagnostic('scanned ' + scanned + ' PSDs, tested ' + checked + ' RGB8 layered files, two edits each')
    assert.ok(checked > 0)
    if (python) {
      const result = spawnSync(
        python,
        [
          '-c',
          `
from pathlib import Path
from psd_tools import PSDImage
import sys
count = 0
for out in Path(sys.argv[2]).glob("*.psd"):
    op, name = out.name.split("-", 1)
    a = PSDImage.open(Path(sys.argv[1])/name)
    b = PSDImage.open(out)
    before, after = list(a.descendants()), list(b.descendants())
    assert len(after) == len(before) + int(op == "add"), name
    assert any(l.name == "修改 🎨" for l in after), name
    for l, r in zip(before, after):
        assert l.layer_id == r.layer_id and l.kind == r.kind, name
        assert len(l._channels) == len(r._channels), name
        for old, new in zip(l._channels, r._channels):
            assert old.compression == new.compression and old.data == new.data, name
    if op == "rename":
        assert a._record.image_data.data == b._record.image_data.data, name
    else:
        assert b.topil(apply_icc=False).getpixel((0, 0))[:3] == (170, 187, 204), name
    count += 1
print(count)
`,
          corpus,
          dir,
        ],
        { encoding: 'utf8', env: { ...process.env, PYTHONOPTIMIZE: '0' } },
      )
      assert.equal(result.status, 0, result.error?.message || result.stderr)
      assert.equal(Number(result.stdout), 2 * checked)
      t.diagnostic('independent psd-tools reader checked ' + result.stdout.trim() + ' saved PSDs')
    }
  })

// This mock checks dialog cancellation, JSON encoding, comparison and close
// policy. Only a real Photoshop session can verify its ExtendScript APIs.
test('Photoshop checker writes escaped JSON, never overwrites reports and only closes files it opened', () => {
  const script = readFileSync(new URL('../scripts/photoshop-check.jsx', import.meta.url), 'utf8').replace(
    /^#target.*\n/,
    '',
  )
  const unit = (n) => ({ as: () => n })
  const text = 'abc 🎨\n\\ 你好\t"\u2028'
  const layer = (id, name) => ({
    id,
    name,
    kind: 'TEXT',
    visible: true,
    opacity: 90,
    blendMode: 'normal',
    textItem: { contents: text, size: unit(12), font: 'Helvetica' },
  })
  for (const scenario of ['ok', 'psb', 'exists', 'open', 'cancel', 'readerror']) {
    const success = scenario === 'ok' || scenario === 'psb'
    const a = { name: 'input.psd', fsName: '/input.psd' },
      b = { name: 'edit.psd', fsName: '/edit.psd' }
    if (scenario === 'psb') {
      a.name = 'input.PSB'
      b.name = 'edit.psb'
      a.fsName = '/' + a.name
      b.fsName = '/' + b.name
    }
    const queue = [a, b]
    let out,
      closed = 0,
      opened = 0
    const output = {
      name: 'test.json',
      fsName: '/test.json',
      exists: scenario === 'exists',
      open(mode) {
        assert.equal(mode, 'w')
        return true
      },
      write(v) {
        out = v
        return true
      },
      close() {},
    }
    const app = {
      version: 'mock',
      documents: scenario === 'open' ? [{ id: 132, fullName: a }] : [],
      open(file) {
        const doc = {
          id: 100 + ++opened,
          width: unit(100),
          height: unit(50),
          channels: [],
          layers: [
            { ...layer(30, 'group'), typename: 'LayerSet', layers: [layer(24, file === a ? 'old' : 'new')] },
          ],
          close(mode) {
            assert.equal(mode, 3)
            closed++
            app.documents.pop()
          },
        }
        if (file === b) doc.layers.push(layer(25, 'extra'))
        if (scenario === 'readerror') delete doc.width
        app.documents.push(doc)
        return doc
      },
    }
    runInNewContext(script, {
      app,
      File: { openDialog: () => (scenario === 'cancel' ? null : queue.shift()), saveDialog: () => output },
      SaveOptions: { DONOTSAVECHANGES: 3 },
      stringIDToTypeID: (s) => s,
      ActionReference: class {
        putIdentifier() {}
      },
      executeActionGet: () => ({ hasKey: (k) => k === 'hasUserMask', getBoolean: () => true }),
      LayerKind: { TEXT: 'TEXT' },
      alert() {},
    })
    if (success) {
      const r = JSON.parse(out)
      assert.equal(r.original.layers[0].children[0].text.contents, text)
      assert.equal(r.original.layers[0].userMask, true)
      assert.deepEqual(r.differences.changed, [{ id: 24, fields: ['name'] }])
      assert.deepEqual(r.differences.addedIDs, [25])
    } else assert.equal(out, undefined)
    assert.equal(opened, success ? 2 : scenario === 'readerror' ? 1 : 0)
    assert.equal(closed, opened)
    assert.equal(app.documents.length, scenario === 'open' ? 1 : 0)
  }
})
