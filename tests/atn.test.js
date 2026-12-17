import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace, sha256 } from '../cli/files.js'
import { readAtn, writeAtn, readAtnStep, writeAtnStep } from '../core/atn-file.js'
import { actionsFromAtn, atnSummary } from '../core/atn-import.js'
import { exportAtn } from '../core/atn-export.js'
import { sampleAtn, sampleActions } from '../scripts/atn-examples.js'
import { analyzeAction, compileAction } from '../core/action-sequence.js'
import { createDocument, applyOperation, locate, saveDocument, openDocument } from '../core/document.js'
import { trial } from '../app/canvas-actions.js'
import { concatBytes } from '../core/channel-bytes.js'
import { signature, be16, be32, unicode } from '../core/resources.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const input = 'validation/photoshop/cases/layers.psd'
const path = 'validation/photoshop/PhotoSuper.atn'
const base = () => openDocument(readFileSync(input))
const build = (...ops) => ({
  version: 1,
  name: '编辑和检查 🚲',
  steps: ops.map((operation) => ({ operation })),
})
function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'photosuper-atn-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = (s) => join(root, s),
    ws = new Workspace(root)
  writeFileSync(file('a.psd'), readFileSync(input))
  writeFileSync(file('b.psb'), readFileSync('validation/photoshop/cases/path-type.psb'))
  writeFileSync(file('demo.atn'), sampleAtn())
  return { root, file, run: (name, p) => execute(name, validate(name, p), ws) }
}
async function play(action, d = base(), values = {}) {
  const { ops } = compileAction(action, d, values)
  return (await trial(JSON.stringify(ops), d, { action: true })).doc
}
test('the checked-in ATN contains three self-contained native actions that survive the JSON bridge', async () => {
  const raw = readFileSync(path)
  assert.ok(raw.equals(sampleAtn()))
  const set = readAtn(raw)
  assert.deepEqual(
    atnSummary(set).actions.map((v) => v.translated),
    [3, 2, 1],
  )
  const actions = actionsFromAtn(raw)
  assert.ok(raw.equals(writeAtn(set)))
  assert.ok(raw.equals(exportAtn(JSON.parse(JSON.stringify(actions))).bytes))
  const doc = await play(actions[0])
  const copy = openDocument(saveDocument(doc)).layers.at(-1)
  assert.equal(copy.name, 'Offset')
  assert.deepEqual([copy.left, copy.top], [18, 13])
  assert.equal(Math.round(copy.opacity * 255), 153)
  const image = await play(actions[2])
  assert.deepEqual([image.width, image.height], [156, 96])
  const d = createDocument(160, 80, '#eefaff')
  const masked = openDocument(saveDocument(await play(actions[1], d)))
  const m = masked.layers[0].mask
  assert.ok(m?.canvas)
  assert.deepEqual([m.left, m.top, m.canvas.width, m.canvas.height], [40, 20, 80, 40])
})
test('truncation, huge counters, unsupported versions and malformed field IDs reject before playback', () => {
  const bytes = sampleAtn()
  for (let i = 0; i < bytes.length; i++) assert.throws(() => readAtn(bytes.subarray(0, i)), Error)
  const over = bytes.slice()
  over.set(be32(0xffffffff), 4)
  assert.throws(() => readAtn(over))
  assert.throws(() => readAtn(be32(4)), /版本/)
  const record = readAtn(bytes).actions[0].steps[0]
  const copy = writeAtnStep(record)
  assert.deepEqual(readAtnStep(copy).event, 'duplicate')
  copy.set(signature('xxxx'), 4)
  assert.throws(() => readAtnStep(copy), /标识/)
  assert.throws(() => readAtnStep(concatBytes([record.raw, be16(0)])), /多余/)
  assert.throws(() => analyzeAction({ version: 1, name: 'x', steps: [] }), /至少/)
})
test('legacy version 12 CharIDs, class references, empty separators and trailing records are preserved', async () => {
  const data = concatBytes([
    be32(12),
    unicode('年代'),
    Uint8Array.of(1),
    be32(2),
    be16(14),
    Uint8Array.of(1, 1),
    be16(4),
    unicode('分隔'),
    Uint8Array.of(0),
    be32(0),
    be16(0),
    Uint8Array.of(0, 0),
    be16(0),
    unicode('选择图层'),
    Uint8Array.of(1),
    be32(1),
    Uint8Array.of(0, 1, 0, 0),
    signature('longslct'),
    be32(6),
    signature('Select'),
    be32(-1),
    be32(1),
    signature('nullobj '),
    be32(1),
    signature('nameLyr '),
    unicode('Probe'),
    Uint8Array.of(10, 50, 255),
  ])
  const set = readAtn(data)
  assert.equal(set.actions[1].steps[0].descriptor.items[0].value[0].value, 'Probe')
  const actions = actionsFromAtn(data)
  assert.ok(Buffer.from(exportAtn(actions).bytes).equals(data))
  assert.throws(() => compileAction(actions[0], base()), /没有启用/)
  assert.equal((await play(actions[1])).dirty, false)
  actions[1].steps[0].operation.name = 'Changed'
  assert.throws(() => exportAtn(actions), /旧版/)
})
test('opaque and disabled original steps survive verbatim, script-like data can never execute', async (t) => {
  const p = project(t)
  const set = readAtn(sampleAtn())
  const target = set.actions[0]
  target.steps.unshift({
    event: 'AdobeScriptAutomation Scripts',
    label: 'Script',
    descriptor: {
      classId: 'dJsc',
      items: [
        { key: 'jsNm', type: 'TEXT', value: 'fake.jsx' },
        { key: 'data', type: 'tdta', value: Uint8Array.of(0, 14, 62, 255) },
        {
          key: 'null',
          type: 'obj ',
          value: [
            { classId: 'Lyr ', kind: 'indx', value: 23 },
            { classId: 'Dcmn', kind: 'Idnt', value: 5 },
          ],
        },
      ],
    },
  })
  const b = writeAtn(set)
  writeFileSync(p.file('script.atn'), b)
  const a = actionsFromAtn(b)
  assert.match(a[0].steps[0].unavailable, /脚本/)
  assert.deepEqual(exportAtn(a).bytes, b)
  await assert.rejects(
    p.run('action', {
      action: 'script.atn',
      input: 'a.psd',
      index: 0,
      allowFiles: true,
      acknowledge: true,
      output: 'output.psd',
    }),
    /第 1 步/,
  )
  assert.ok(!existsSync(p.file('output.psd')))
  await assert.rejects(p.run('action', { action: 'script.atn', output: 'copy.atn' }), /acknowledg/)
  assert.ok(!existsSync(p.file('copy.atn')))
  a[0].steps[0].disabled = true
  const output = exportAtn(a)
  assert.ok(output.notes.some((v) => v.includes('原始')))
  assert.deepEqual(
    readAtn(output.bytes).actions[0].steps[0].raw.subarray(2),
    readAtn(b).actions[0].steps[0].raw.subarray(2),
  )
  assert.equal((await play(a[0])).layers.at(-1).name, 'Offset')
})
test('new ATN properties round trip, edits update native records, and unrepresentable changes fail', async () => {
  const a = structuredClone(sampleActions[0])
  a.name = '复制 ✨'
  a.steps[1].operation.blendMode = 'multiply'
  const [first] = actionsFromAtn(exportAtn(a).bytes)
  assert.equal(first.name, a.name)
  first.name = '变更'
  first.steps[1].operation.opacity = 0.75
  const [changed] = actionsFromAtn(exportAtn(first).bytes)
  assert.equal(changed.name, '变更')
  assert.equal(changed.steps[1].operation.opacity, 0.75)
  assert.equal(changed.steps[1].operation.blendMode, 'multiply')
  assert.equal((await play(changed)).layers.at(-1).opacity, 0.75)
  first.steps[0].disabled = true
  assert.throws(() => exportAtn(first), /目标|选中/)
  assert.throws(() => exportAtn(build({ op: 'text', x: 0, y: 4, size: 11, text: 'test' })), /不能导出/)
  assert.throws(
    () => exportAtn(build({ op: 'set', id: '@active', opacity: { $param: 'n', default: 1 } })),
    /变量/,
  )
  assert.throws(() => exportAtn(build({ op: 'delete', id: 7 })), /目标/)
})
test('physical and percentage sizes, selection masks and centered offsets evaluate against the playback document', async () => {
  const d = createDocument(201, 101, '#142938')
  applyOperation(d, { op: 'imageSize', resolution: 144 })
  const s = applyOperation(d, { op: 'rect', x: 10, y: 15, width: 20, height: 10, color: '#aabbff' })
  applyOperation(d, {
    op: 'transform',
    id: s,
    scalePercent: [200, 200],
    offset: [3, -4],
    offsetUnit: 'points',
  })
  const l = locate(d, s).l
  assert.deepEqual([l.left, l.top, l.canvas.width, l.canvas.height], [6, 2, 40, 20])
  applyOperation(d, { op: 'select', kind: 'rectangle', unit: 'percent', x: 0, y: 0, width: 100, height: 100 })
  assert.deepEqual([d.selection.width, d.selection.height], [201, 101])
  applyOperation(d, { op: 'imageSize', unit: 'percent', width: 50 })
  assert.deepEqual([d.width, d.height], [101, 51])
  applyOperation(d, { op: 'imageSize', unit: 'points', width: 72, height: 36 })
  assert.deepEqual([d.width, d.height], [144, 72])
  assert.throws(() => applyOperation(d, { op: 'imageSize', width: 1.25 }), /整数/)
  const mask = actionsFromAtn(sampleAtn())[1]
  assert.equal((await play(mask, d, { active: s })).selection, null)
})
test('dynamic target selection, smart filters, isolated history and inline color survive replay', async () => {
  const a = build(
    { op: 'checkpoint', action: 'mark', name: 'before' },
    { op: 'targetLayer', name: 'Probe' },
    { op: 'duplicate', id: '$2', name: 'Temporary' },
    { op: 'checkpoint', action: 'restore', name: 'before' },
    { op: 'targetLayer', name: 'Probe' },
    { op: 'duplicate', id: '$5', name: 'New' },
    { op: 'fill', id: '$6', color: '#234567', opacity: 0.9 },
    { op: 'convertSmart', id: '$6' },
    { op: 'smartFilter', id: '$8', kind: 'gaussian blur', params: { radius: 2 } },
  )
  const round = actionsFromAtn(exportAtn(a).bytes)[0]
  const d = await play(round)
  assert.ok(!d.layers.some((l) => l.name === 'Temporary'))
  const top = openDocument(saveDocument(d)).layers.at(-1)
  assert.equal(top.placedLayer.filter.list[0].type, 'gaussian blur')
  assert.throws(
    () => applyOperation(d, { op: 'checkpoint', action: 'restore', name: 'before' }, {}),
    /找不到/,
  )
  const second = base()
  applyOperation(second, { op: 'layer', name: 'Probe' })
  assert.throws(() => applyOperation(second, { op: 'targetLayer', name: 'Probe' }), /同名/)
})
test('Convert to Layers maps the original-size ATN event and selects its result', async () => {
  const unpack = { op: 'smartToLayers', id: '$2', placement: 'original', keepOriginal: false }
  const a = build({ op: 'targetLayer', name: 'Probe' }, { op: 'convertSmart', id: '$1' }, unpack, {
    op: 'duplicate',
    id: '$3',
    name: 'From object',
  })
  const bytes = exportAtn(a).bytes
  const round = actionsFromAtn(bytes)[0]
  assert.equal(round.steps[1].operation.bounds, 'layers')
  assert.deepEqual(round.steps[2].operation, unpack)
  assert.deepEqual(round.steps[3].operation.id, '$3')
  const d = await play(round)
  const top = openDocument(saveDocument(d)).layers.at(-1)
  assert.equal(top.name, 'From object')
  assert.ok(!top.placedLayer)
  assert.deepEqual(exportAtn(round).bytes, bytes)
  const old = a.steps[1].operation
  a.steps[1].operation = { ...old, bounds: 'canvas' }
  assert.throws(() => exportAtn(a), /完整画布/)
  a.steps[1].operation = old
  for (const custom of [{ keepOriginal: true }, { placement: 'current' }]) {
    a.steps[2].operation = { ...unpack, ...custom }
    assert.throws(() => exportAtn(a), /JSON/)
  }
})
test('CLI inspects, converts and batches without ambiguous choice, stale reads or overwrites', async (t) => {
  const p = project(t)
  const result = await p.run('action', { action: 'demo.atn' })
  assert.equal(result.result.actions.length, 3)
  const expectAction = sha256(sampleAtn())
  assert.equal(result.result.actionSha256, expectAction)
  await assert.rejects(p.run('action', { action: 'demo.atn', input: 'a.psd', dryRun: true }), /index/)
  await assert.rejects(p.run('action', { action: 'demo.atn', index: 99 }), /index/)
  await assert.rejects(
    p.run('action', { action: 'demo.atn', index: 0, expectAction: 'a'.repeat(64) }),
    /changed/,
  )
  await p.run('action', { action: 'demo.atn', output: 'demo.json' })
  await p.run('action', { action: 'demo.json', output: 'copy.atn' })
  assert.ok(readFileSync(p.file('copy.atn')).equals(sampleAtn()))
  await assert.rejects(p.run('action', { action: 'demo.json', output: 'copy.atn' }), /exists/)
  await p.run('action', { action: 'demo.atn', input: 'a.psd', index: 0, expectAction, output: 'out.psd' })
  assert.equal(openDocument(readFileSync(p.file('out.psd'))).layers.at(-1).name, 'Offset')
  const jobs = [{ input: 'a.psd' }, { input: 'b.psb' }]
  await p.run('batch', { action: 'demo.atn', index: 2, output: 'small.zip', jobs })
  const zip = unzipSync(readFileSync(p.file('small.zip')))
  const names = Object.keys(zip).filter((s) => s.endsWith('.psd') || s.endsWith('.psb'))
  assert.equal(names.length, 2)
  assert.equal(openDocument(zip[names[0]]).width, 156)
})
test('MCP lists action sets, previews indexed playback and exports only authorized formats', async (t) => {
  const p = project(t)
  const c = new Client({ name: 'atn-check', version: '1' })
  t.after(() => c.close())
  await c.connect(
    new StdioClientTransport({ command: process.execPath, args: ['cli/index.js', 'mcp', '--root', p.root] }),
  )
  const call = (args) => c.callTool({ name: 'photosuper_action', arguments: { action: 'demo.atn', ...args } })
  const info = await call({})
  assert.equal(JSON.parse(info.content[0].text).actions[2].steps, 1)
  const output = await call({ input: 'a.psd', index: 0, dryRun: true })
  assert.ok(output.content.some((v) => v.type === 'image'))
  assert.ok((await call({ output: 'unexpected.jsx' })).isError)
  assert.ok(!existsSync(p.file('unexpected.jsx')))
})
