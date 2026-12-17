import test from 'node:test'
import assert from 'node:assert/strict'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { unzipSync, strFromU8 } from 'fflate'
import { runHost, script, suiteFiles } from './interop-host.js'
import { verifyContent } from '../core/interop-content.js'
import { photoshopCopy16 } from '../core/psd-handoff.js'
import { fixture, parseManifest, adler, rotationProbe } from '../core/interop.js'
import { reviewRun, returnArchive, validateReport, compareQuarterTurn } from '../core/interop-review.js'
import {
  openDocument,
  flatten,
  renderDocument,
  saveDocument,
  applyOperation as edit,
} from '../core/document.js'

async function analyze(results) {
  return await reviewRun({
    load: async (name) => {
      assert.ok(!name.includes('..'))
      if (!results[name]) throw Error('missing ' + name)
      return results[name]
    },
    decode: async (bytes) => {
      const image = await loadImage(bytes)
      const c = createCanvas(image.width, image.height)
      c.getContext('2d').drawImage(image, 0, 0)
      return c
    },
  })
}
function small() {
  const data = suiteFiles()
  const lines = data['suite.tsv'].toString().trim().split('\n')
  data['suite.tsv'] = Buffer.from(
    [...lines.slice(0, 2), ...lines.filter((line) => /^(layers|type|embedded)\.psd\t/.test(line))].join(
      '\n',
    ) + '\n',
  )
  return data
}
test('the outbound suite contains genuine native fixture data for layered editing', () => {
  const files = suiteFiles(),
    suite = parseManifest(files['suite.tsv'].toString())
  assert.equal(suite.phase, 'outbound')
  assert.equal(suite.entries.length, 53)
  for (const spec of suite.entries) {
    assert.deepEqual(fixture(spec.file, files['cases/' + spec.file]), spec)
    if (rotationProbe(spec.mode)) continue
    const m = flatten(openDocument(files['cases/' + spec.file]).layers).find((l) => l.name === 'Probe')
    assert.ok(Math.abs(m.opacity - 0.83) < 0.005)
  }
  for (const k of [
    'text',
    'smart',
    'filters',
    'masks',
    'vectors',
    'boards',
    'comps',
    'frames',
    'timeline',
    'slices',
    'paths',
    'extraChannels',
    'effects',
    'adjustments',
    'fills',
  ])
    assert.ok(
      suite.entries.some((entry) => entry[k] > 0),
      k,
    )
  assert.deepEqual(
    new Set(suite.entries.map((entry) => entry.mode)),
    new Set(['Lab', 'Grayscale', 'CMYK', 'RGB', 'Bitmap', 'Indexed', 'Multichannel', 'Duotone']),
  )
  assert.deepEqual(new Set(suite.entries.map((entry) => entry.depth)), new Set([1, 8, 16, 32]))
})
test('simulated host exercises two handoffs, actual edit preservation, source protection and pixel detection', async () => {
  const files = suiteFiles()
  const initial = runHost(files, { previewMismatch: 'layers.png' })
  assert.equal(initial.report.completeEdits, 53)
  assert.equal(initial.report.origin.reopened, true)
  assert.equal(initial.report.stacks.error, undefined)
  assert.equal(initial.report.stacks.errors.length, 0)
  assert.equal(initial.report.stacks.files.length, 14)
  assert.ok(initial.results['stack-controls/medn.psd'])
  assert.ok(initial.results['checks/native-stacks.json'])
  assert.equal(initial.report.structureDifferences, 0)
  assert.equal(initial.calls.protected, false)
  assert.equal(initial.report.photoshop, 'SIMULATION ONLY')
  const { info, edits } = await analyze(initial.results)
  assert.equal(info.stacks.samples, 11)
  assert.equal(info.stacks.withinOne, 11)
  assert.ok(
    info.stacks.rows.find((r) => r.code === 'plain').fields.some((f) => f.key === 'Type' && f.value === 2),
  )
  assert.equal(info.total, 53)
  assert.equal(info.prepared, 54)
  assert.equal(info.changed, 1)
  assert.deepEqual(
    info.rows.filter((r) => r.issues.length).map((r) => [r.file, r.issues]),
    [],
  )
  assert.equal(info.structural, 0)
  assert.ok(info.rows.every((row) => !row.unchecked.includes('channels')))
  assert.ok(info.rows.reduce((n, row) => n + (row.channels?.verified || 0), 0) > 200)
  for (const k of [
    'placed-pdf.psd',
    'analysis.psd',
    'metadata.psd',
    'camera-original.psd',
    'pencil.psb',
    'multi-style.psd',
    'region-16.psb',
    'region-alpha.psd',
    'panorama.psd',
    'focus-stack.psd',
    'stack-stats.psd',
    'hdr-merge.psd',
    'exr-parts.psd',
    'lookup-grid.psd',
    'lookup-link.psd',
    'hue-ranges.psd',
    'map-stops.psd',
    'dissolve-field.psd',
    'noise-gradient.psd',
    'noise-gradient-16.psd',
  ])
    assert.ok(info.rows.find((r) => r.file === k).checks.length >= 2)
  assert.equal(info.rows.filter((r) => r.rotatedChannels).length, 4)
  assert.equal(info.rows.find((r) => r.file === 'layers.psd').metrics.affected, 56)
  assert.ok(info.rows.find((r) => r.file === 'frames.psd').unchecked.includes('open.frames'))
  // Never copy executable material from a user-selected report directory.
  initial.results['Run.jsx'] = Buffer.from('foreign')
  const returned = unzipSync(returnArchive(script, edits))
  assert.equal(strFromU8(returned['Run.jsx']), script)
  const manifest = parseManifest(strFromU8(returned['suite.tsv']))
  assert.equal(manifest.phase, 'return')
  assert.equal(manifest.entries.length, 54)
  const card = flatten(openDocument(returned['cases/type.psd']).layers)
  assert.equal(card.find((l) => l.name === 'TypeTarget').text.text, 'EDIT ME P S')
  assert.ok(card.find((l) => l.name === 'ReturnStripe'))
  // A successful host response must never obscure a changed native parameter.
  for (const [file, keys] of Object.entries({
    panorama: ['融合蒙版'],
    'focus-stack': ['融合蒙版'],
    'stack-stats': ['统计模式', '堆栈内容'],
    'hdr-merge': ['返回稿曝光值'],
    'exr-parts': ['返回稿曝光值'],
    'lookup-grid': ['通道顺序', 'ICC 配置文件'],
    'lookup-link': ['查找表类型与仿色'],
    'hue-ranges': ['色相范围与调整量', '可选颜色九组墨量'],
    'map-stops': ['颜色标记', '透明度标记'],
    'dissolve-field': ['图层不透明度'],
    'noise-gradient': ['随机种子'],
    'noise-gradient-16': ['随机种子'],
  })) {
    const row = { file: file + '.psd', issues: [], unchecked: [] }
    const path = 'cases/' + row.file
    verifyContent(openDocument(files[path]), openDocument(returned[path]), row)
    for (const key of keys)
      assert.ok(
        row.issues.some((text) => text.startsWith(key + ' · ')),
        row.file + ' ' + key,
      )
  }
  const result = runHost(returned)
  const back = await analyze(result.results)
  assert.equal(back.info.editable, 54)
  assert.equal(back.info.structural, 0)
  assert.equal(back.info.phase, 'return')
  assert.equal(back.edits.length, 0)
  assert.equal(result.calls.protected, false)
})
test('a host document already open, a disallowed path, a missing descriptor and a save refusal are never counted as a clean pass', async () => {
  const cases = small()
  const run = runHost(cases, { reuse: 'layers.psd', failSave: 'type.psd', noDescriptor: true })
  const rows = run.report.rows
  assert.equal(rows[0].stage, 'open')
  assert.equal(rows[1].stage, 'save')
  assert.equal(rows[2].steps.resume, true)
  assert.ok(rows[2].unchecked.includes('open.descriptors'))
  assert.equal(run.report.completeEdits, 1)
  assert.equal(run.calls.protected, false)
  const { info } = await analyze(run.results)
  assert.equal(info.editable, 1)
  assert.equal(info.unresolved, 3)
  const invalid = structuredClone(run.report)
  invalid.rows[0].file = '../other.psd'
  assert.throws(() => validateReport(invalid))
  const bad = cases['suite.tsv'].toString().replace('layers.psd', '../bad.psd')
  assert.throws(() => parseManifest(bad))
  cases['suite.tsv'] = Buffer.from(bad)
  const blocked = runHost(cases)
  assert.equal(blocked.report, null)
  assert.equal(blocked.calls.opened, 0)
})
test('corrupt input and missing replies stay isolated with no accidental return file', async () => {
  const cases = small()
  cases['cases/layers.psd'][120] ^= 1
  const { report, results } = runHost(cases)
  assert.equal(report.rows[0].stage, 'copy')
  assert.notEqual(adler(results['inputs/layers.psd']), report.rows[0].adler)
  delete results['saved/type.psd']
  const { info, edits } = await analyze(results)
  assert.ok(info.rows[0].error)
  assert.ok(info.rows[1].error)
  assert.deepEqual(
    edits.map((r) => r.name),
    ['embedded.psd', 'origin.psd'],
  )
})

test('an interrupted desktop session reuses checked records and leaves missing or inconsistent ones unresolved', async () => {
  const { results } = runHost(small())
  delete results['report.json']
  delete results['checks/type.psd.json']
  results['checks/embedded.psd.json'] = results['checks/layers.psd.json']
  const { info, edits } = await reviewRun({
    load: async (n) => results[n],
    decode: async () => {
      throw Error('preview unavailable')
    },
    interrupted: true,
  })
  assert.equal(info.total, 3)
  assert.equal(info.editable, 1)
  assert.equal(info.interrupted, true)
  assert.deepEqual(
    edits.map((e) => e.name),
    ['layers.psd', 'origin.psd'],
  )
  assert.equal(info.rows.filter((r) => r.stage === 'interrupted').length, 2)
  const session = JSON.parse(results['checks/session.json'])
  session.expected[0].file = '../invalid.psd'
  results['checks/session.json'] = Buffer.from(JSON.stringify(session))
  await assert.rejects(reviewRun({ load: async (n) => results[n], interrupted: true }), /文件名/)
})

test('print cases use exact reordered channel samples and reject different ink records and pixels', () => {
  const files = suiteFiles()
  for (const mode of ['indexed', 'bitmap', 'multichannel', 'duotone']) {
    const src = files['cases/print-' + mode + '.psd']
    const a = openDocument(src),
      b = openDocument(src)
    edit(b, { op: 'rotateCanvas', angle: 90 })
    assert.deepEqual(compareQuarterTurn(a, openDocument(saveDocument(b))), [])
    const wrong = openDocument(src)
    edit(wrong, { op: 'rotateCanvas', angle: -90 })
    assert.ok(compareQuarterTurn(a, openDocument(saveDocument(wrong))).some((s) => s.includes('pixels')))
    if (mode === 'indexed') {
      const corrupt = new Uint8Array(saveDocument(b))
      corrupt[32] ^= 1
      assert.ok(compareQuarterTurn(a, openDocument(corrupt)).includes('colorModeData'))
    }
  }
  assert.throws(() => fixture('cover.psd', files['cases/tiff-text.tif']), /格式与测试名/)
  assert.throws(() => fixture('cover.tif', files['cases/layers.psd']), /格式与测试名/)
})
test('a changed pixel channel and a removed note fail even with the same layer count', () => {
  const files = suiteFiles()
  const data = files['cases/analysis.psd']
  const before = openDocument(data),
    after = openDocument(data)
  edit(after, { op: 'note', action: 'clear' })
  edit(after, { op: 'fill', id: after.layers[0].id, color: '#ff1199' })
  const saved = openDocument(saveDocument(after))
  const row = { file: 'analysis.psd', issues: [], unchecked: [] }
  verifyContent(before, saved, row)
  assert.equal(row.unchecked.length, 0)
  assert.ok(row.issues.some((text) => text.includes('注释')))
  assert.ok(row.channels.affected > 0)
  assert.ok(row.channels.changed > 0)
  assert.ok(row.checks.includes('取样点'))
})

test('the reviewer distinguishes verified host rounding from an arbitrary one-word change', () => {
  const files = suiteFiles()
  for (const file of ['lab.psd', 'cmyk-16.psb']) {
    const source = files['cases/' + file]
    const before = openDocument(source)
    const after = openDocument(photoshopCopy16(source).bytes)
    const row = { file, issues: [], unchecked: [] }
    verifyContent(before, after, row)
    assert.deepEqual(row.issues, [])
    assert.ok(row.rounding16.samples > 1000)
    assert.equal(row.rounding16.samples, row.channels.affected)
    assert.equal(row.rounding16.planes, row.channels.changed)
    assert.equal(row.rounding16.peak, 1)
    assert.ok(row.rounding16.details.every((entry) => entry.label && entry.changed > 0))
    // Reversing the comparison has exactly the same deltas. It must
    // still be flagged because stable input words were changed.
    const reverse = { file, issues: [], unchecked: [] }
    verifyContent(after, before, reverse)
    assert.equal(reverse.channels.peak, 1)
    assert.ok(reverse.issues.length)
    assert.equal(reverse.rounding16, undefined)
  }
})

test('duplicate effects, pencil samples and masked smart object content need independent comparisons', () => {
  const files = suiteFiles()
  for (const [file, key, change] of [
    [
      'pencil.psb',
      '手绘曲线 · 红',
      (d) => {
        const layer = flatten(d.layers).find((l) => l.name === 'PencilTarget')
        const red = [...layer.adjustment.values[1]]
        red[126]--
        edit(d, { op: 'editAdjustment', id: layer.id, kind: 'curves', maps: { red } })
      },
    ],
    [
      'multi-style.psd',
      '投影参数和顺序',
      (d) => {
        const id = flatten(d.layers).find((l) => l.name === 'StyleTarget').id
        edit(d, { op: 'effect', id, kind: 'dropShadow', index: 0, moveTo: 1 })
      },
    ],
    [
      'region-alpha.psd',
      '嵌入区域内容',
      (d) => {
        const id = flatten(d.layers).find((l) => l.name === 'MaskedInset').id
        const inner = openDocument(d.assets[0].data)
        edit(inner, { op: 'set', id: inner.layers[1].id, name: 'Changed' })
        const data = saveDocument(inner)
        edit(d, { op: 'replaceSmart', id, filename: 'Inset.psd', data, canvas: renderDocument(inner) })
      },
    ],
  ]) {
    const data = files['cases/' + file]
    const before = openDocument(data),
      after = openDocument(data)
    change(after)
    const row = { file, issues: [], unchecked: [] }
    verifyContent(before, openDocument(saveDocument(after)), row)
    assert.ok(
      row.issues.some((v) => v.includes(key)),
      row.issues.join(' '),
    )
    assert.equal(row.unchecked.length, 0)
  }
})
