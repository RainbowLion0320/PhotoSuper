import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync, unzipSync } from 'fflate'
import '../cli/engine.js'
import {
  createDocument,
  openDocument,
  saveDocument,
  applyOperation as edit,
  inspectDocument,
  snapshot,
} from '../core/document.js'
import { checkedEps, saveEps } from '../core/eps-write.js'
import { originalPlane } from '../core/channels.js'
import { scanPSD } from '../core/preserve.js'
import { epsDirectory, originalEps } from '../core/eps-read.js'
import { signature, view } from '../core/resources.js'
import { fileInfo } from '../core/file-info.js'
import { packDocument, unpackDocument } from '../core/render-copy.js'
import { modeCopy } from '../app/save-copy.js'
import { decodeMaterial, openContents, updateContents } from '../core/smart-contents.js'
import { extractAsset } from '../core/linked-data.js'
import { verifySaved } from '../core/audit.js'

const plane = (doc, i = 0) => originalPlane(doc.original, scanPSD(doc.original), i)
function make(mode = 'RGB', depth = 8) {
  const d = createDocument(61, 37, '#f3f6ff', { mode, depth, resolution: 240.5 })
  edit(d, { op: 'rect', x: 10, y: 7, width: 17, height: 23, color: '#0f4fa2' })
  return d
}
const spot = {
  op: 'channel',
  action: 'add',
  name: '光油 (A) \\12',
  value: 130,
  color: '#cc4590',
  kind: 'spot',
  opacity: 0.73,
}
test('EPS modes, both Photoshop encodings, header-only copy and override resolution', () => {
  for (const mode of ['RGB', 'CMYK', 'Grayscale', 'Lab', 'Bitmap'])
    for (const encoding of ['binary', 'hex', 'ascii85']) {
      const d = mode === 'Bitmap' ? make() : make(mode)
      if (mode === 'Bitmap') edit(d, { op: 'convertMode', mode, depth: 1, flatten: true })
      const source = saveDocument(d),
        scan = scanPSD(source)
      const b = saveEps(d, { encoding }),
        q = openDocument(b)
      assert.equal(q.mode, mode)
      assert.equal(q.resolution, 240.5)
      assert.equal(inspectDocument(q).format, 'EPS')
      assert.equal(originalEps(q), b)
      assert.equal(saveEps(q, { original: true }), b)
      assert.equal(q.eps.encoding, encoding)
      for (let c = 0; c < scan.channels - Number(scan.hasMergedAlpha); c++)
        assert.deepEqual(plane(q, c), originalPlane(source, scan, c))
      assert.equal(openDocument(saveEps(q, { resolution: 300 })).resolution, 300)
      assert.deepEqual(saveDocument(d), source)
    }
})

test('Photoshop ImageData accepts planar scanlines with pad planes, mixed newlines and interleaved CMYK', () => {
  const input = signature(
    '%!PS-Adobe-3.0 EPSF-3.0\r%%BoundingBox: 0 0 10 12\r\n%%HiResBoundingBox: 0 0 1.5 1\r%%EndComments\r%ImageData: 3 2 8 3 1 3 2 "beginimage"\r/beginimage { } def\nbeginimage\r010203040506070809aaaaaa\n101112131415161718bbbbbb\r',
  )
  const d = openDocument(input)
  assert.equal(d.resolution, 144)
  assert.deepEqual([...plane(d, 0)], [1, 2, 3, 16, 17, 18])
  assert.deepEqual([...plane(d, 1)], [4, 5, 6, 19, 20, 21])
  assert.deepEqual([...plane(d, 2)], [7, 8, 9, 22, 23, 24])
  const cmyk = openDocument(
    signature(
      '%!PS-Adobe-3.0 EPSF-3.0\n%%EndComments\n%ImageData: 2 1 8 4 0 1 2 "go"\n/Decode [0 1 0 1 0 1 0 1] def\ngo\n00ff1234 90807060\n',
    ),
  )
  assert.deepEqual([...plane(cmyk, 0)], [255, 111])
  assert.deepEqual([...plane(cmyk, 3)], [203, 159])
  assert.throws(() => openDocument(input.slice(0, -5)), /截断|不足/)
})

test('A zero-alpha region prints as paper. Half-tones retain their existing matte and invisible source colors remain untouched', () => {
  for (const mode of ['RGB', 'CMYK', 'Grayscale', 'Lab']) {
    const doc = createDocument(4, 2, null, { mode })
    const id = edit(doc, { op: 'rect', x: 1, y: 0, width: 3, height: 2, color: '#000000' })
    edit(doc, { op: 'set', id, opacity: 0.5 })
    const b = saveDocument(doc),
      d = openDocument(b),
      copy = b.slice(),
      q = openDocument(saveEps(d))
    for (let c = 0; c < scanPSD(q.original).channels; c++) {
      assert.equal(plane(q, c)[0], mode === 'Lab' && c ? 128 : 255)
      assert.equal(plane(q, c)[1], plane(d, c)[1])
    }
    assert.deepEqual(b, copy)
  }
})
test('DCS single file with DOS TIFF or EPSI previews, DCS 2.0 package and legacy process files', () => {
  const d = make('CMYK'),
    initial = snapshot(d)
  edit(d, spot)
  edit(d, { op: 'channel', action: 'add', name: 'Mask', value: 17 })
  const src = openDocument(saveDocument(d))
  for (const format of ['dcs2', 'dcs2files', 'dcs1'])
    for (const preview of ['epsi', 'tiff']) {
      const legacy = format === 'dcs1'
      const { bytes: b, report: r } = checkedEps(legacy ? initial : d, { format, preview })
      const q = openDocument(b)
      assert.equal(q.mode, 'CMYK')
      assert.equal(q.resolution, 240.5)
      assert.equal(q.eps.preview, preview)
      assert.equal(r.verified, legacy ? 4 : 5)
      assert.deepEqual(r.omitted, legacy ? [] : ['Mask'])
      assert.equal(q.eps.plates.length, r.verified)
      assert.equal(originalEps(q), b)
      if (!legacy) {
        assert.deepEqual(plane(q, 4), plane(src, 4 + Number(scanPSD(src.original).hasMergedAlpha)))
        assert.equal(q.plates[0].name, spot.name)
        assert.equal(q.plates[0].kind, 'spot')
        assert.equal(q.plates[0].color, spot.color)
        assert.equal(q.plates[0].opacity, spot.opacity)
      }
      const pre = openDocument(b, { epsPreview: true })
      assert.equal(pre.mode, preview === 'epsi' ? 'Grayscale' : 'RGB')
      assert.equal(pre.eps.previewOnly, true)
      assert(!originalEps(pre))
      if (format === 'dcs2') {
        for (const p of q.eps.plates) {
          const part = b.subarray(p.offset, p.offset + p.size)
          assert.equal(openDocument(part).mode, 'Grayscale')
          assert.equal(part.length, p.size)
        }
      } else {
        const files = unzipSync(b)
        assert.throws(() => openDocument(files['separation.eps']), /缺少 DCS/)
        assert.deepEqual(plane(openDocument(zipSync(files))), plane(q))
        delete files[Object.keys(files).at(-1)]
        assert.throws(() => openDocument(zipSync(files)), /数量不符/)
      }
    }
  assert.throws(() => saveEps(d, { format: 'dcs1' }), /专色/)
  const all = openDocument(saveEps(d, { format: 'dcs2', includeChannels: true }))
  assert.deepEqual(
    all.plates.map((p) => p.name),
    [spot.name, 'Mask'],
  )
})
test('DCS separates duotone, including an ink named Black, without forcing process CMYK', () => {
  const d = make()
  edit(d, { op: 'convertMode', mode: 'Duotone', flatten: true })
  const q = openDocument(saveEps(d, { format: 'dcs2', convert: true }))
  assert.equal(q.mode, 'Multichannel')
  assert.deepEqual(
    q.plates.map((p) => p.name),
    d.duotone.inks.map((p) => p.name),
  )
  assert.throws(() => saveEps(q, { format: 'eps', convert: true }), /多通道/)
})

test('EPS resources retain named clipping paths and ICC. Metadata is opt-in. Unmodified copy is disabled on edits', async () => {
  const d = make()
  const id = edit(d, { op: 'shape', kind: 'ellipse', x: 4, y: 3, width: 47, height: 27 })
  edit(d, { op: 'path', action: 'save', id, name: 'Cut' })
  edit(d, { op: 'path', action: 'clip', index: 0, flatness: 1 })
  edit(d, { op: 'metadata', fields: { title: '未公开的标题' } })
  edit(d, { op: 'colorProfile', action: 'assign', profile: 'srgb' })
  const b = saveEps(d),
    q = openDocument(b)
  assert.equal(q.clippingPath.name, 'Cut')
  assert(Buffer.from(b).includes('eoclip newpath'))
  assert(!fileInfo(q).fields.title)
  assert.equal(q.profile.name, d.profile.name)
  const { payload } = await packDocument(d, async () => {})
  const copy = unpackDocument(structuredClone(payload))
  const full = modeCopy(copy, {
    op: 'saveEps',
    options: { metadata: true, clip: false, profile: false },
  }).bytes
  const reopen = openDocument(full)
  assert.equal(reopen.clippingPath, undefined)
  assert(!epsDirectory(full).profile)
  assert.equal(fileInfo(reopen).fields.title, '未公开的标题')
  edit(q, { op: 'rect', x: 3, y: 3, width: 4, height: 4, color: '#ef2301' })
  assert.throws(() => saveEps(q, { original: true }), /未修改/)
  const psd = verifySaved(q, saveDocument(q))
  assert.equal(psd.layers.length, 2)
  assert.equal(psd.clippingPath.name, 'Cut')
})
test('DCS ZIP, external links, binary ranges and preview-only input are bounded and never interpreted', () => {
  const doc = make('CMYK')
  const zip = saveEps(doc, { format: 'dcs2files' })
  const damaged = zip.slice()
  damaged[100] ^= 1
  assert.throws(() => openDocument(damaged), /校验/)
  const files = unzipSync(zip)
  assert.throws(() => openDocument(zipSync({ '../part.eps': files['separation.eps'] })), /非法/)
  const binary = saveEps(doc, { preview: 'tiff' })
  view(binary).setUint32(20, 35, true)
  assert.throws(() => openDocument(binary), /偏移/)
  const dcs = Buffer.from(saveEps(doc, { format: 'dcs2' }))
  const found = dcs.indexOf('EPS #') + 5
  dcs.write('0000000001', found)
  assert.throws(() => openDocument(dcs), /偏移/)
  assert.throws(
    () =>
      openDocument(
        signature(
          '%!PS-Adobe-3.0 EPSF-3.0\n%%PlateFile: (Red) EPS Local ../../never-read.eps\n%%EndComments\n',
        ),
      ),
    /缺少 DCS/,
  )
  const eps = signature(
    '%!PS-Adobe-3.0 EPSF-3.0\n%%EndComments\n%%BeginPreview: 2 1 1 1\n% 40\n%%EndPreview\nshowpage\n',
  )
  assert.throws(() => openDocument(eps), /没有可直接读取/)
  assert.deepEqual([...plane(openDocument(eps, { epsPreview: true }))], [255, 0])
  assert.throws(
    () => openDocument(signature('%!PS-Adobe-3.0 EPSF-3.0\n%ImageData: 99999 66000 8 4 0 1 1 "x"\nx\n')),
    /16384/,
  )
})
test('EPS smart objects retain exact source bytes until changed. Edits embed a layered Photoshop copy', async () => {
  const d = make(),
    data = saveEps(d, { preview: 'epsi' })
  const op = await decodeMaterial(data, 'badge.eps')
  const id = edit(d, { op: 'placeSmart', ...op })
  const psd = verifySaved(d, saveDocument(d)),
    layer = psd.layers.find((l) => l.id === id)
  assert.deepEqual(Buffer.from(extractAsset(psd, layer).data), Buffer.from(data))
  const { doc, file } = await openContents(psd, layer)
  assert.equal(updateContents(id, doc, file).data, file.data)
  edit(doc, { op: 'text', x: 1, y: 8, text: 'A', color: '#2200ff', size: 8 })
  const changed = updateContents(id, doc, file)
  assert.equal(changed.filename, 'badge.psd')
  edit(psd, changed)
  const out = verifySaved(psd, saveDocument(psd))
  assert.equal(inspectDocument(out).layers[0].smart.format, 'psd')
})
test('Explicit conversion and lossy state are reported accurately', () => {
  const d = make('Lab', 16)
  assert.throws(() => saveEps(d), /convert/)
  const { bytes, report } = checkedEps(d, { encoding: 'jpeg', convert: true })
  assert.equal(report.verified, 0)
  assert(report.lossy)
  assert.equal(openDocument(bytes).mode, 'RGB')
  assert.equal(d.depth, 16)
  assert.equal(d.mode, 'Lab')
})

test('Per-pixel TAC statistics exclude spot channels and keep tiny peaks when the proof image is reduced', async () => {
  const { inkProof, inkReport, inkPreview } = await import('../core/print-proof.js')
  const d = createDocument(1600, 3, '#ffffff', { mode: 'CMYK' })
  edit(d, spot)
  const q = openDocument(saveEps(d, { format: 'dcs2' }))
  const s = scanPSD(q.original)
  const at = 1599,
    ptr = s.composite + 2
  for (let i = 0; i < 4; i++) q.original[ptr + i * 4800 + at] = 0
  const proof = inkProof(q)
  const report = inkReport(proof, 399)
  assert.equal(report.process.peak, 400)
  assert.equal(report.process.over, 1)
  assert.equal(report.process.x, at)
  assert.equal(report.process.y, 0)
  assert.equal(report.inks.length, 5)
  assert.equal(inkReport(proof, 400).process.over, 0)
  const canvas = inkPreview(proof, 'total', 399)
  const bytes = canvas.getContext('2d').getImageData(canvas.width - 1, 0, 1, 1).data
  assert.deepEqual([...bytes], [241, 55, 108, 255])
  assert.throws(() => inkPreview(proof, 5), /印版/)
})
test('ASCII85 groups, partial tuples and overflow checks', async () => {
  const { ascii85, un85 } = await import('../core/eps-ascii.js')
  assert.equal(Buffer.from(ascii85(new Uint8Array(4))).toString(), 'z~>\n')
  for (const len of [1, 2, 3, 4, 5, 27, 127, 300, 120301]) {
    const data = Uint8Array.from({ length: len }, (_, i) => i % 256)
    assert.deepEqual(un85(ascii85(data), 0, len), data)
  }
  for (const code of ['zu~>', 'uuuuu~>', 'a~>', '!!z~>', 'zzzz~>', 'ABCDE'])
    assert.throws(() => un85(signature(code), 0, 10), /ASCII85/)
})
