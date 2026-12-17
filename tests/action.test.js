import { test } from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { execute } from '../cli/engine.js'
import { validate } from '../cli/schema.js'
import { Workspace, sha256 } from '../cli/files.js'
import { ActionRecorder } from '../core/action-recorder.js'
import { compileAction, layerPaths, analyzeAction, rearrangeAction } from '../core/action-sequence.js'
import {
  applyOperation as act,
  createDocument,
  openDocument,
  saveDocument,
  locate,
  snapshot,
  flatten,
} from '../core/document.js'
import { trial } from '../app/canvas-actions.js'
import { exampleSteps } from '../cli/operation-examples.js'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

const example = {
  version: 1,
  name: 'Cover',
  targets: { title: { type: 'text', path: ['TypeTarget'] } },
  steps: [
    {
      operation: {
        op: 'editText',
        id: '@title',
        text: { $param: 'title', default: 'A' },
        color: { $param: 'ink', default: '#4499aa' },
      },
    },
    { operation: { op: 'effect', id: '@title', kind: 'dropShadow', size: 7, distance: 5, opacity: 0.65 } },
    { operation: { op: 'rect', x: 17, y: 21, width: 38, height: 23, color: '#ee8933' } },
    { operation: { op: 'set', id: '$3', name: 'Accent', opacity: 0.74 } },
  ],
}
const replace = (from, steps) => ({ ...from, steps })
function setup(t) {
  const path = mkdtempSync(join(tmpdir(), 'photosuper-action-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  const file = (s) => join(path, s)
  for (const name of ['type.psd', 'path-type.psb', 'layers.psd', 'embedded.psd'])
    writeFileSync(file(name), readFileSync('validation/photoshop/cases/' + name))
  writeFileSync(file('cover.json'), JSON.stringify(example))
  const workspace = new Workspace(path)
  return { file, path, run: (name, p) => execute(name, validate(name, p), workspace) }
}
const doc = () => createDocument(320, 200, '#223344')
test('recording refers to the initial selection, exact paths and previous results across a changed ID allocation', async () => {
  const d = doc()
  const id = act(d, { op: 'text', text: 'Title', name: 'T', x: 15, y: 43, size: 16 })
  const label = act(d, { op: 'text', text: 'Hello', name: 'Subtitle', x: 15, y: 73, size: 14 })
  act(d, { op: 'group', name: 'Letters', ids: [id, label] })
  const recorder = new ActionRecorder(d, id, 'Poster')
  const step = (from, operation) => {
    const copy = snapshot(from)
    const result = act(copy, operation)
    recorder.capture(from, copy, [operation], [result], operation.op)
    return copy
  }
  const d1 = step(d, { op: 'editText', id, text: 'Heading' })
  const d2 = step(d1, { op: 'set', id: label, visible: false })
  const d3 = step(d2, { op: 'rect', ...{ x: 12, y: 28, width: 100, height: 25 }, color: '#abcdef' })
  const d4 = step(d3, { op: 'set', id: d3.layers.at(-1).id, name: 'Strip' })
  const task = recorder.action
  assert.equal(task.steps[0].operation.id, '@active')
  assert.equal(task.steps[1].operation.id, '@layer1')
  assert.deepEqual(task.targets.layer1.path, ['Letters', 'Subtitle'])
  assert.equal(task.steps[3].operation.id, '$3')
  const dest = doc()
  act(dest, { op: 'layer', name: 'Extra' })
  const id2 = act(dest, { op: 'text', text: 'Title', name: 'Changed', x: 15, y: 43, size: 16 })
  const label2 = act(dest, { op: 'text', text: 'Other', name: 'Subtitle', x: 15, y: 75, size: 14 })
  act(dest, { op: 'group', name: 'Letters', ids: [id2, label2] })
  assert.notEqual(id, id2)
  const resolved = compileAction(task, dest, { active: id2 })
  const { doc: after } = await trial(JSON.stringify(resolved.ops), dest)
  assert.equal(locate(after, id2).l.text.text, 'Heading')
  assert.equal(locate(after, label2).l.hidden, true)
  assert.equal(after.layers.at(-1).name, 'Strip')
  assert.equal(locate(dest, id2).l.text.text, 'Title')
  recorder.seek(d1)
  assert.equal(recorder.length, 1)
  recorder.seek(d4)
  assert.equal(recorder.length, 4)
  assert.throws(() => recorder.seek(dest))
  assert.throws(() => recorder.capture(d4, d4, [{ op: 'paste', clip: {} }], [1], 'Foreign'))
  assert.equal(recorder.length, 4)
})
test('disabled and reordered steps preserve references while missing or ambiguous targets fail explicitly', () => {
  const d = doc()
  const id = act(d, { op: 'text', text: 'T', name: 'TypeTarget', x: 5, y: 45, size: 12 })
  const second = act(d, { op: 'duplicate', id, name: 'TypeTarget' })
  assert.throws(() => compileAction(example, d), /同名/)
  const settings = { targets: { title: second }, params: { title: '$1' } }
  const plan = compileAction(example, d, settings)
  assert.equal(plan.ops[0].id, second)
  assert.equal(plan.ops[0].text, '$1')
  const reordered = rearrangeAction(example, [2, 0, 3, 1])
  assert.equal(reordered.steps[2].operation.id, '$1')
  assert.throws(() => rearrangeAction(example, [0, 1, 3]))
  assert.throws(() => rearrangeAction(example, [0, 1, 3, 2]))
  const changed = structuredClone(example)
  changed.steps[1].disabled = true
  assert.equal(compileAction(changed, d, settings).ops.at(-1).id, '$2')
  changed.steps[2].disabled = true
  assert.throws(() => compileAction(changed, d, settings), /停用/)
  assert.throws(() => compileAction(example, d, { targets: { title: 1 } }), /对应图层/)
  assert.throws(() => compileAction(example, d, { targets: { tt: 1 } }), /未知/)
  assert.equal(layerPaths(d).length, 3)
})
test('variables are data, prompt and unsupported steps require attention, project reads require explicit opt-in', () => {
  const d = doc()
  assert.throws(() => analyzeAction([{ op: 'set', id: { $param: 'layer', default: 1 }, name: 'x' }]))
  assert.throws(() =>
    analyzeAction([
      { op: 'set', id: 1, name: { $param: 'key', default: 'a' } },
      { op: 'set', id: 1, name: { $param: 'key', default: 'b' } },
    ]),
  )
  assert.throws(
    () =>
      compileAction([{ op: 'layer', name: { $param: 'key', default: 'ok' } }], d, { params: { key: 11 } }),
    /类型/,
  )
  assert.throws(() => compileAction([{ op: 'layer' }], d, { params: { key: 1 } }), /未知参数/)
  assert.throws(() => analyzeAction([{ op: 'set', id: '$1', name: 'test' }]))
  assert.throws(() => analyzeAction([{ op: 'layer', name: { $param: 'constructor', default: 'bad' } }]))
  const steps = [
    { operation: { op: 'layer', name: 'test' }, note: 'check layer' },
    { unavailable: 'custom plugin' },
  ]
  assert.throws(() => compileAction(replace(example, steps), d), /check layer/)
  assert.throws(() => compileAction(replace(example, steps), d, { acknowledge: true }), /plugin/)
  steps[1].disabled = true
  assert.equal(compileAction(replace(example, steps), d, { acknowledge: true }).ops.length, 1)
  const disk = [{ op: 'editContents', id: '@active', ops: [{ op: 'image', path: 'local.png' }] }]
  assert.equal(analyzeAction(disk).project, true)
  assert.throws(() => compileAction(disk, d), /项目文件/)
  assert.ok(compileAction(disk, d, {}, { allowFiles: true }))
  for (const ops of Object.values(exampleSteps))
    assert.equal(compileAction(ops, d, {}, { allowFiles: true }).ops.length, ops.length)
})
test('action inspection, stale checks, exact caller parameters, no overwrites and one verified mixed PSD/PSB batch', async (t) => {
  const { file, run } = setup(t)
  const action = 'cover.json',
    input = 'type.psd'
  const original = readFileSync(file(input))
  const inspected = await run('action', { action })
  assert.equal(inspected.result.params.title, 'A')
  const config = {
    action,
    input,
    dryRun: true,
    params: { title: 'Header' },
    expectAction: inspected.result.actionSha256,
  }
  const plan = await run('action', config)
  assert.equal(plan.result.dryRun, true)
  assert.equal(plan.result.action.bindings.title, 2)
  assert.ok(plan.preview.byteLength > 50)
  await assert.rejects(run('action', { ...config, expectAction: 'a'.repeat(64) }), { code: 'STALE_ACTION' })
  await assert.rejects(run('action', { ...config, expect: 'b'.repeat(64) }), { code: 'STALE_INPUT' })
  await run('action', { ...config, dryRun: false, output: 'Header.psd' })
  const saved = openDocument(readFileSync(file('Header.psd')))
  assert.equal(locate(saved, 2).l.text.text, 'Header')
  assert.equal(saved.layers.at(-1).name, 'Accent')
  await assert.rejects(run('action', { ...config, dryRun: false, output: 'Header.psd' }), {
    code: 'OUTPUT_EXISTS',
  })
  const jobs = [
    { input, params: { title: 'June' }, expect: sha256(original), name: '../A/B' },
    { input: 'path-type.psb', params: { title: 'July' } },
  ]
  const preview = await run('batch', { action, jobs, dryRun: true })
  assert.ok(preview.preview)
  assert.equal(preview.result.files.length, 2)
  assert.equal(preview.result.files[0].name, '001-_A_B.psd')
  const out = await run('batch', { action, jobs, output: 'result.zip' })
  const entries = unzipSync(readFileSync(file('result.zip')))
  const psb = openDocument(entries['002-path-type.psb'])
  assert.ok(psb.psb)
  assert.equal(locate(psb, 2).l.text.text, 'July')
  await run('batch', { action, jobs, format: 'psd', output: 'psds.zip' })
  const converted = openDocument(unzipSync(readFileSync(file('psds.zip')))['002-path-type.psd'])
  assert.equal(converted.psb, false)
  assert.equal(locate(converted, 2).l.text.text, 'July')
  assert.equal((await run('action', { ...config, format: 'PSB' })).result.format, 'PSB')
  assert.equal(sha256(readFileSync(file(input))), sha256(original))
  assert.ok(entries['index.png'].length > 1000)
  assert.deepEqual(JSON.parse(new TextDecoder().decode(entries['report.json'])).files, out.result.files)
  await run('batch', { action, jobs, format: 'png', maxSize: 100, output: 'images.zip' })
  const png = unzipSync(readFileSync(file('images.zip')))['002-path-type.png']
  assert.equal(new DataView(png.buffer, png.byteOffset, png.length).getUint32(16), 100)
  await assert.rejects(
    run('batch', { action, jobs: [jobs[0], { input: 'layers.psd' }], output: 'partial.zip' }),
    /第 2 项/,
  )
  assert.equal(existsSync(file('partial.zip')), false)
  await assert.rejects(
    run('batch', { action, jobs: [jobs[0], { input: '../elsewhere.psd' }], output: 'denied.zip' }),
    { code: 'OUTSIDE_ROOT' },
  )
  assert.equal(existsSync(file('denied.zip')), false)
})
test('MCP action and batch inspect, dry run and archive through the stdio server', async (t) => {
  const { path, file } = setup(t)
  const client = new Client({ name: 'action-test', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['cli/index.js', 'mcp', '--root', path],
  })
  t.after(() => client.close())
  await client.connect(transport)
  const call = (s, args) => client.callTool({ name: 'photosuper_' + s, arguments: args })
  const action = 'cover.json',
    input = 'type.psd'
  const info = await call('action', { action })
  assert.equal(info.structuredContent.name, 'Cover')
  const test = await call('action', { action: example, input, dryRun: true, params: { title: 'Sample' } })
  assert.ok(!test.isError, test.content[0].text.slice(0, 200))
  assert.ok(test.content[1].data)
  const jobs = [{ input, params: { title: 'Sample' } }]
  const batch = await call('batch', { action, jobs, output: 'check.zip' })
  assert.ok(!batch.isError, batch.content[0].text.slice(0, 200))
  assert.ok(existsSync(file('check.zip')))
  const bad = await call('batch', { action, jobs: [...jobs, { input: 'layers.psd' }], output: 'bad.zip' })
  assert.equal(bad.isError, true)
  assert.ok(!existsSync(file('bad.zip')))
})

import { dataRows, dataJobs, sampleTable } from '../core/action-data.js'

test('batch variables from UTF-8 CSV and TSV preserve quoted titles, types and input boundaries', async (t) => {
  const params = { title: 'Word, "quoted"\npart two', weight: 0.75, hidden: true }
  assert.deepEqual(dataJobs('\uFEFF' + sampleTable(params), params), [{ name: '版本 1', params }])
  assert.deepEqual(dataJobs('$input\t$name\tweight\thidden\ntype.psd\tTitle\t0.25\t否\n', params), [
    { input: 'type.psd', name: 'Title', params: { weight: 0.25, hidden: false } },
  ])
  assert.deepEqual(dataRows('title\n"=1+1"'), [{ title: '=1+1' }])
  for (const table of [
    'name,name\n1,2',
    'x\n"unclosed',
    'name,short\nmissing',
    'title\n"ok"x',
    'title\nx"',
    '__proto__\n1',
  ])
    assert.throws(() => dataRows(table), table)
  assert.throws(() => dataJobs('missing\nok', params), /未定义/)
  assert.throws(() => dataJobs('weight\n0x8', params), /数字/)
  assert.throws(() => dataJobs('hidden\nmaybe', params), /true/)
  const { run, file } = setup(t)
  writeFileSync(file('titles.csv'), '$name,title,ink\nA,"City, Bay",#eeaa33\nB,"Fresh Air",#eefaff\n')
  const result = await run('batch', {
    action: 'cover.json',
    data: 'titles.csv',
    template: 'type.psd',
    output: 'labels.zip',
  })
  assert.equal(result.result.files.length, 2)
  const saved = openDocument(unzipSync(readFileSync(file('labels.zip')))['001-A.psd'])
  assert.equal(locate(saved, 2).l.text.text, 'City, Bay')
  writeFileSync(file('bad.csv'), '$input,title\ntype.psd,Hello\n../private.psd,Bad\n')
  await assert.rejects(run('batch', { action: 'cover.json', data: 'bad.csv', output: 'denied.zip' }), {
    code: 'OUTSIDE_ROOT',
  })
  assert.ok(!existsSync(file('denied.zip')))
})
