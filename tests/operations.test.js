import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createCanvas } from '@napi-rs/canvas'
import { z } from 'zod'
import { commands, validate, operations } from '../cli/schema.js'
import { Workspace } from '../cli/files.js'
import { execute } from '../cli/engine.js'
import {
  operationGuide,
  describeOperation,
  searchOperations,
  availableKinds,
} from '../cli/operation-guide.js'
import { advertisedSchema } from '../cli/mcp.js'
import { appendOperations } from '../core/references.js'
import { trial } from '../app/canvas-actions.js'
import { createDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

test('the operation index covers every edit, all required keys and exact nested constraints', () => {
  const index = operationGuide()
  assert.deepEqual(
    Object.values(index.groups).flat().sort(),
    operations.element.options.map((o) => o.shape.op.value).sort(),
  )
  for (const o of operations.element.options) {
    const op = o.shape.op.value
    const item = describeOperation(op, { full: true })
    assert.ok(item.title && item.summary)
    assert.deepEqual(item.schema, z.toJSONSchema(o), op)
    assert.ok(
      item.example.some((e) => e.op === op),
      op,
    )
    const entry = operationGuide({ op, field: 'op' })
    assert.equal(entry.schema.const, op)
    assert.equal(entry.required, true)
  }
  assert.deepEqual(operationGuide({ op: 'move' }).required, ['id', 'x', 'y'])
  assert.equal(operationGuide({ op: 'set', field: 'opacity' }).schema.maximum, 1)
  assert.equal(operationGuide({ op: 'text', field: 'spans' }).schema.type, 'array')
  assert.ok(searchOperations('内容识别').some((x) => x.op === 'contentScale'))
  assert.equal(searchOperations('smartFilter')[0].op, 'smartFilter')
  assert.equal(operationGuide({ query: '高斯模糊' }).matches[0].matchingKinds['gaussian blur'], '高斯模糊')
  assert.ok(searchOperations('curve').some((x) => x.op === 'editAdjustment'))
  assert.ok(searchOperations('色阶').some((x) => x.op === 'adjustment'))
  assert.throws(() => operationGuide({ field: 'width' }))
  assert.throws(() => operationGuide({ op: '__proto__' }))
  assert.throws(() => operationGuide({ op: 'guide', field: 'constructor' }))
  assert.equal(operationGuide({ query: 'no-such-step-here' }).count, 0)
})
test('MCP discovery is compact and full strict validation still runs before editing', () => {
  const size = (f) =>
    Buffer.byteLength(
      JSON.stringify(Object.fromEntries(Object.keys(commands).map((k) => [k, z.toJSONSchema(f(k))]))),
    )
  const before = size((k) => commands[k]),
    published = size(advertisedSchema)
  assert.ok(published < before * 0.12 && published < 50000)
  for (const cmd of ['apply', 'new', 'selection']) {
    const source = cmd === 'new' ? { width: 50, height: 50 } : { input: 'book.psd' }
    const payload = { ...source, ops: [{ op: 'text', text: '$1', size: 15 }] }
    assert.deepEqual(advertisedSchema(cmd).parse(payload), payload)
    assert.deepEqual(validate(cmd, payload), payload)
    for (const ops of [
      [{ op: 'set', id: 1, opacity: 7 }],
      [{ op: 'text', text: 'hi', unknown: true }],
      [{ op: 'unknown' }],
    ]) {
      const args = advertisedSchema(cmd).parse({ ...source, ops })
      assert.throws(() => validate(cmd, args), { code: 'INVALID_ARGUMENT' })
    }
  }
})
test('appending a demo changes only local batch references', () => {
  const a = [{ op: 'text', text: '$2' }]
  const b = [
    { op: 'text', text: '$1' },
    { op: 'group', name: '$2', ids: ['$1', '$base'] },
    { op: 'smartFilter', id: '$1', from: '$2' },
    { op: 'editContents', id: '$2', ops: [{ op: 'set', id: '$1', name: '$1' }] },
    { op: 'slice', sliceId: '$2', sliceIds: ['$1', 4] },
    { op: 'copy', id: '$1', path: 'file.psd' },
  ]
  const result = appendOperations(a, b)
  assert.equal(result[1].text, '$1')
  assert.deepEqual(result[2].ids, ['$2', '$base'])
  assert.equal(result[2].name, '$2')
  assert.equal(result[3].id, '$2')
  assert.equal(result[3].from, '$3')
  assert.equal(result[4].id, '$3')
  assert.equal(result[4].ops[0].id, '$1')
  assert.deepEqual(result[5].sliceIds, ['$2', 4])
  assert.equal(result[6].id, '$1')
  assert.deepEqual(b[1].ids, ['$1', '$base'])
})
test('every published operation example validates, saves, reads back and produces a real preview', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'photosuper-guide-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const source = createCanvas(26, 32)
  source.getContext('2d').fillRect(2, 2, 18, 21)
  writeFileSync(join(root, 'asset.png'), source.toBuffer('image/png'))
  const ws = new Workspace(root)
  const color = '#263843'
  const anchor = createDocument(320, 200, color)
  const original = saveDocument(anchor)
  let inCanvas = 0
  for (const { op, scope } of searchOperations()) {
    try {
      const ops = describeOperation(op).example
      const p = validate('new', { width: 320, height: 200, background: color, dryRun: true, ops })
      const { result, preview } = await execute('new', p, ws)
      assert.equal(preview.toString('ascii', 1, 4), 'PNG')
      assert.equal(result.dryRun, true)
      if (scope === 'project') {
        await assert.rejects(trial(JSON.stringify(ops), anchor), /置入/)
        continue
      }
      const { doc } = await trial(JSON.stringify(ops), anchor)
      const bytes = saveDocument(doc)
      verifySaved(doc, bytes)
      assert.equal(doc.width, result.width)
      assert.equal(doc.height, result.height)
      inCanvas++
    } catch (error) {
      throw new Error(op + ' · ' + error.message, { cause: error })
    }
  }
  assert.equal(inCanvas, searchOperations('', true).length)
  assert.deepEqual(saveDocument(anchor), original)
  assert.deepEqual(readdirSync(root), ['asset.png'])
})
test('canvas preview refuses file operations and malformed nested steps without modifying the source', async () => {
  const doc = createDocument(100, 80, '#001144')
  for (const item of [
    { op: 'copy', path: 'other.psd' },
    { op: 'pattern', action: 'import', library: 'set.pat' },
    { op: 'colorProfile', action: 'assign', profileFile: 'test.icc' },
    { op: 'layer', ignored: true },
    { op: 'set', id: '$base', opacity: 'yes' },
    { op: 'editContents', id: '$1', ops: [{ op: 'placeSmart', path: 'test.psd' }] },
  ]) {
    const steps = item.op === 'editContents' ? [{ op: 'convertSmart', id: '$base' }, item] : [item]
    await assert.rejects(trial(JSON.stringify(steps), doc), /第 [12] 步/)
  }
  assert.equal(doc.layers.length, 1)
})

test('all filter and adjustment variants provide runnable parameter examples including embedded LUTs', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ps-variants-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const canvas = createCanvas(30, 20)
  canvas.getContext('2d').fillRect(2, 2, 15, 12)
  writeFileSync(join(root, 'asset.png'), canvas.toBuffer('image/png'))
  const ws = new Workspace(root)
  for (const op of ['pixelFilter', 'smartFilter', 'adjustment', 'editAdjustment']) {
    for (const kind of Object.keys(availableKinds(op))) {
      const help = operationGuide({ op, kind })
      const ops = help.example
      assert.equal(ops.at(-1).kind, kind)
      try {
        const p = validate('new', { width: 320, height: 200, background: '#263843', dryRun: true, ops })
        const { preview } = await execute('new', p, ws)
        assert.ok(preview.byteLength > 50)
      } catch (error) {
        throw new Error(op + ' ' + kind + ' · ' + error.message, { cause: error })
      }
    }
  }
  const details = operationGuide({ op: 'smartFilter', kind: '高斯模糊' })
  assert.equal(details.params.radius.min, 0.1)
  assert.equal(details.params.radius.default, 3)
  assert.equal(operationGuide({ op: 'adjustment', kind: '照片滤镜' }).settings.density.max, 1)
  assert.ok(operationGuide({ op: 'adjustment', kind: 'channel mixer', mode: 'CMYK' }).settings['black.black'])
  assert.throws(() => operationGuide({ op: 'move', kind: 'liquify' }))
})
