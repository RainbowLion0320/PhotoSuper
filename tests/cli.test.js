import { rawFixture } from './raw-fixture.js'
import { localCMYK } from './local-cmyk.js'
import { settingsFixture } from './csf-fixture.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { encodePng, decodePng } from '../core/png-pixels.js'
import { decodeJpeg } from '../core/jpeg-codec.js'

const entry = fileURLToPath(new URL('../cli/index.js', import.meta.url))

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'photosuper-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const at = (name) => join(dir, name)
  function run(args, { input, error } = {}) {
    const res = spawnSync(process.execPath, [entry, ...args], {
      cwd: dir,
      encoding: 'utf8',
      input,
      timeout: 15000,
    })
    assert.ifError(res.error)
    if (error) {
      assert.equal(res.status, 1, res.stdout + res.stderr)
      assert.equal(JSON.parse(res.stderr).error.code, error, res.stderr)
      assert.equal(res.stdout, '')
      return
    }
    assert.equal(res.status, 0, res.stderr)
    return JSON.parse(res.stdout)
  }
  return { dir, at, run }
}

test('CLI and MCP expose editable shape redraws and distinguish the preview from its cached layers', async (t) => {
  const { staleShape } = await import('./stale-shape.js')
  const { dir, at, run } = fixture(t)
  const input = 'cached.psb', original = Buffer.from(staleShape(true))
  writeFileSync(at(input), original)
  assert.equal(run(['compare', input]).metrics.max, 0)
  const result = run(['compare', input, '--redraw-shapes', '-o', 'delta.png'])
  assert.equal(result.kind, 'shapes')
  assert.deepEqual(result.shapes, { layers: 2, visible: 1, cached: 2 })
  assert.equal(result.metrics.max, 255)
  assert.equal(decodePng(readFileSync(at('delta.png'))).width, 64)
  run(['compare', input, '--redraw-shapes', '--against', input], { error: 'INVALID_ARGUMENT' })
  assert.deepEqual(run(['operations', '--op', 'shape', '--field', 'dashUnit']).schema.enum, ['pixels', 'width'])
  const client = new Client({ name: 'shape-redraw', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const call = params => client.callTool({ name: 'photosuper_compare', arguments: { input, ...params } })
    const comparison = await call({ redrawShapes: true })
    assert.ok(!comparison.isError, comparison.content[0].text)
    assert.deepEqual(comparison.structuredContent.metrics, result.metrics)
    assert.deepEqual(comparison.structuredContent.shapes, result.shapes)
    assert.equal(comparison.content[1].type, 'image')
    assert.ok((await call({ against: input, redrawShapes: true })).isError)
    const shape = {
      op: 'shape', name: 'Edge', kind: 'rectangle', x: 7.25, y: 4.75,
      width: 72.375, height: 48, strokeWidth: 3, dashes: [4, 2], dashUnit: 'width', alignPixels: true,
    }
    const edit = await client.callTool({
      name: 'photosuper_new',
      arguments: { width: 92, height: 76, ops: [shape], output: 'new.psd' },
    })
    assert.ok(!edit.isError, edit.content[0].text)
    const v = run(['inspect', 'new.psd']).layers.find(l => l.vector).vector
    assert.equal(v.alignPixels, true)
    assert.equal(v.dashUnit, 'width')
    assert.deepEqual(v.dashPreview.pattern, [12, 6])
    assert.equal(run(['compare', 'new.psd', '--redraw-shapes']).metrics.max, 0)
    assert.deepEqual(readFileSync(at(input)), original)
  } finally {
    await client.close()
  }
})

test('CLI and MCP rebuild a placeholder PSD while leaving the source unchanged', async (t) => {
  const { placeholder } = await import('./rebuild-preview.js')
  const { dir, at, run } = fixture(t)
  const input = 'stale.psd', ops = [{ op: 'rebuildComposite' }]
  const bytes = Buffer.from(placeholder())
  writeFileSync(at(input), bytes)
  const inspect = run(['inspect', input])
  assert.equal(inspect.previewState, 'solid')
  const first = run(['apply', input, '--ops', JSON.stringify(ops), '-o', 'cli.psd'])
  assert.notEqual(first.sha256, inspect.sha256)
  const client = new Client({ name: 'preview-rebuild', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const call = (params) => client.callTool({ name: 'photosuper_apply', arguments: { input, ops, ...params } })
    const bad = await call({ dryRun: true, ops: [{ ...ops[0], flatten: true }] })
    assert.ok(bad.isError)
    const result = await call({ dryRun: true })
    assert.ok(!result.isError, result.content[0].text)
    assert.equal(JSON.parse(result.content[0].text).sha256, first.sha256)
    const p = decodePng(Buffer.from(result.content[1].data, 'base64'))
    assert.deepEqual([...p.data.slice(0, 4)], [19, 43, 61, 255])
    assert.equal(existsSync(at('mcp.psd')), false)
    const written = await call({ output: 'mcp.psd' })
    assert.ok(!written.isError, written.content[0].text)
    assert.deepEqual(readFileSync(at('mcp.psd')), readFileSync(at('cli.psd')))
    assert.deepEqual(readFileSync(at(input)), bytes)
    assert.equal(run(['inspect', 'mcp.psd']).previewState, undefined)
    const { absentText } = await import('./preview-recovery.js')
    const typeBytes = Buffer.from(absentText())
    writeFileSync(at('title.psd'), typeBytes)
    const restore = { input: 'title.psd', ops: [{ op: 'rebuildComposite', restoreText: true }] }
    assert.equal(run(['inspect', restore.input]).previewState, 'text')
    const preview = await call({ ...restore, dryRun: true })
    assert.ok(!preview.isError, preview.content[0].text)
    assert.ok(decodePng(Buffer.from(preview.content[1].data, 'base64')).data.some((v) => v < 80))
    const title = await call({ ...restore, output: 'restored.psd' })
    assert.ok(!title.isError, title.content[0].text)
    const inspectTitle = run(['inspect', 'restored.psd'])
    assert.equal(inspectTitle.previewState, undefined)
    assert.equal(inspectTitle.layers.find((l) => l.type === 'text').text, 'Format 9g')
    const inputs = [input, restore.input, 'restored.psd']
    const plan = run(['migrate', ...inputs, '--rebuild-previews', 'flagged', '--restore-text', '--dry-run'])
    assert.equal(plan.summary.rebuiltPreviews, 2)
    assert.equal(plan.summary.restoredText, 1)
    assert.equal(plan.files[2].unchanged, true)
    const archive = await client.callTool({
      name: 'photosuper_migrate',
      arguments: { inputs, rebuildPreviews: 'flagged', restoreText: true, output: 'fixed.zip' },
    })
    assert.ok(!archive.isError, archive.content[0].text)
    assert.deepEqual(archive.structuredContent.summary, plan.summary)
    assert.equal(archive.structuredContent.files[1].previewRepair.readback.max, 0)
    const again = run(['migrate', 'fixed.zip', '--rebuild-previews', 'flagged', '--dry-run'])
    assert.equal(again.archive.verified, 3)
    assert.equal(again.summary.rebuiltPreviews, 0)
    writeFileSync(at('edge.psd'), absentText(false, 0))
    const fit = run(['migrate', 'edge.psd', '--rebuild-previews', 'flagged', '--fit-missing-text', '--dry-run'])
    assert.deepEqual(fit.files[0].previewRepair.placement, { clipped: 0, moved: 1 })
    const titled = await call({ input: 'edge.psd', ops: [{ op: 'rebuildComposite', restoreText: 'fit' }],
      output: 'fit.psd' })
    assert.ok(!titled.isError, titled.content[0].text)
    const batch = await client.callTool({
      name: 'photosuper_migrate',
      arguments: { inputs: ['edge.psd'], rebuildPreviews: 'flagged', restoreText: 'fit', dryRun: true },
    })
    assert.ok(!batch.isError, batch.content[0].text)
    assert.deepEqual(batch.structuredContent.files[0].previewRepair.placement, { clipped: 0, moved: 1 })
    assert.deepEqual(readFileSync(at(restore.input)), typeBytes)
  } finally {
    await client.close()
  }
})

test('CLI and MCP inspect CSF settings, use an embedded space and keep temporary plates untagged', {
  skip: !existsSync(localCMYK),
}, async (t) => {
  const { run, at, dir } = fixture(t)
  const file='settings.CSF'
  const input='print.psd'
  const press=readFileSync(localCMYK)
  run(['profiles','--profile','display-p3','-o','p3.icc'])
  writeFileSync(at(file), settingsFixture({ wRGB:readFileSync(at('p3.icc')), wCMY:press }))
  const list=run(['profiles','--file',file])
  assert.deepEqual(list.spaces.map(s=>s.workingSpace),['RGB','CMYK'])
  run(['profiles','--file',file,'--space','CMYK','-o','press.icc'])
  assert.deepEqual(readFileSync(at('press.icc')),press)
  run(['profiles','--file',file,'-o','bad.icc'],{error:'INVALID_ARGUMENT'})
  const source=run(['new','--width','30','--height','19','--mode','CMYK','--background','#cd6845','-o',input])
  const assigned=run(['render',input,'--working-profile',file,'-o','session.png'])
  assert.equal(assigned.sha256,run(['render',input,'--working-profile','press.icc','-o','control.png']).sha256)
  const client=new Client({name:'csf',version:'1'})
  await client.connect(new StdioClientTransport({ command:process.execPath, args:[entry,'mcp','--root',dir] }))
  try {
    const call=async(name,args)=>{
      const res=await client.callTool({name:'photosuper_'+name,arguments:args})
      assert.ok(!res.isError,res.content[0].text)
      return JSON.parse(res.content[0].text)
    }
    assert.equal((await call('profiles',{file,space:'RGB'})).profile.id,'display-p3')
    const work={op:'colorProfile',action:'working',profileFile:file}
    const temp=await call('apply',{input,ops:[work],dryRun:true})
    assert.equal(temp.sha256,source.sha256)
    assert.equal(temp.colorProfile.working.name,assigned.workingProfile)
    const tag=await call('apply',{input,ops:[{...work,action:'assign',space:'CMYK'}],dryRun:true})
    assert.equal(tag.colorProfile.embedded.name,assigned.workingProfile)
    const risk = 'risk.psb'
    run(['apply',input,'--ops','[{"op":"adjustment","kind":"vibrance"}]','-o',risk])
    const trial = run(['migrate',input,risk,'--working-profile',file,'--protect-adjustments','--dry-run'])
    assert.equal(trial.summary.protectedAdjustments,1)
    assert.equal(trial.files[0].unchanged,true)
    assert.equal(trial.files[1].workingProfile,assigned.workingProfile)
    const bundle = await call('migrate',{
      inputs:[input,risk],workingProfile:file,protectAdjustments:true,output:'print.zip',
    })
    assert.deepEqual(bundle.summary,trial.summary)
    assert.equal(bundle.files[0].sha256,source.sha256)
    assert.equal(bundle.files[1].protection.display.max,0)
    const returned = await call('migrate',{inputs:['print.zip'],protectAdjustments:true,dryRun:true})
    assert.equal(returned.summary.atRisk,0)
    assert.equal(returned.files[1].unchanged,true)
    assert.equal(returned.files[1].sha256,bundle.files[1].sha256)
    for (const extra of [{workingProfile:'p3.icc'},{workingProfile:'../missing.icc'},{protectAdjustments:'true'}]) {
      const res=await client.callTool({name:'photosuper_migrate',arguments:{inputs:[input],dryRun:true,...extra}})
      assert.ok(res.isError)
    }
  } finally {
    await client.close()
  }
})

test('CLI and MCP render untagged plates using a local press without embedding it', {
  skip: !existsSync(localCMYK),
}, async (t) => {
  const { run, at, dir } = fixture(t)
  const input = 'print.psd'
  writeFileSync(at('press.icc'), readFileSync(localCMYK))
  const source = run(['new', '--width', '30', '--height', '19', '--mode', 'CMYK',
    '--background', '#cd6845', '-o', input])
  const assign = [{ op: 'colorProfile', action: 'assign', profileFile: 'press.icc' }]
  const tagged = run(['apply', input, '--ops', JSON.stringify(assign), '-o', 'tag.psd'])
  const name = tagged.colorProfile.embedded.name
  const render = run(['render', input, '--working-profile', 'tag.psd', '-o', 'session.png'])
  assert.equal(render.workingProfile, name)
  assert.equal(render.sha256, run(['render', 'tag.psd', '-o', 'control.png']).sha256)
  const client = new Client({ name: 'temporary-profile-test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({command: process.execPath, args: [entry, 'mcp', '--root', dir]}))
  try {
    const ops = [{ op: 'colorProfile', action: 'working', profileFile: 'tag.psd' }]
    const dry = await client.callTool({name: 'photosuper_apply', arguments: { input, ops, dryRun: true }})
    const result = JSON.parse(dry.content[0].text)
    assert.equal(result.sha256, source.sha256)
    assert.equal(result.colorProfile.working.name, name)
    assert.equal(result.colorProfile.embedded, null)
    const img = await client.callTool({name: 'photosuper_render', arguments: { input, workingProfile: 'press.icc' }})
    assert.equal(JSON.parse(img.content[0].text).workingProfile, name)
    const bmp = (msg) => decodePng(Buffer.from(msg.content[1].data, 'base64')).data
    assert.equal(bmp(img).length, 30 * 19 * 4)
    assert.deepEqual(bmp(img), bmp(dry))
  } finally {
    await client.close()
  }
})

test('CLI sends CMYK through JPEG, PDF and PSD without silently converting to RGB', (t) => {
  const { at, run } = fixture(t)
  writeFileSync(at('source.psd'), readFileSync('validation/photoshop/cases/cmyk.psd'))
  const options = JSON.stringify({ progressive: true, paths: true, quality: 98 })
  const args = ['render', 'source.psd', '--color-space', 'document', '--jpeg', options]
  const file = run([...args, '-o', 'best.jpeg'])
  assert.equal(file.mode, 'CMYK')
  assert.equal(file.quality, 98)
  const jpeg = decodeJpeg(readFileSync(at('best.jpeg')))
  assert.deepEqual([jpeg.channels, jpeg.adobe, jpeg.progressive], [4, 0, true])
  assert.equal(run(['inspect', 'best.jpeg']).mode, 'CMYK')
  run(['apply', 'best.jpeg', '--ops', '[]', '-o', 'native.psd'])
  assert.equal(run(['inspect', 'native.psd']).mode, 'CMYK')
  run(['pdf', 'native.psd', '--settings', '{"compression":"jpeg","layers":true}', '-o', 'print.pdf'])
  assert.equal(run(['inspect', 'print.pdf']).mode, 'CMYK')
  run([...args, '-o', 'wrong.png'], { error: 'INVALID_ARGUMENT' })
  assert.equal(existsSync(at('wrong.png')), false)
})

test('CLI migrates an explicit input list, accepts a mapFonts preset and protects the ZIP', (t) => {
  const { at, run } = fixture(t)
  const bytes = readFileSync('validation/photoshop/cases/type.psd')
  writeFileSync(at('Type.psdt'), bytes)
  writeFileSync(at('fonts.json'), JSON.stringify({op:'mapFonts',mapping:[{from:'ArialMT',to:'Arial-BoldMT'}]}))
  const plan = run(['migrate','Type.psdt','unknown.psd','--previews','--dry-run','--assets','[]'])
  assert.equal(plan.dryRun, true)
  assert.equal(plan.summary.thumbnails, 1)
  assert.equal(plan.summary.failed, 1)
  assert.equal(plan.files[1].error, 'ENOENT')
  const args = ['migrate','--inputs','["Type.psdt"]','--preset','fonts.json','-o','transfer.zip']
  assert(!existsSync(at('transfer.zip')))
  const saved = run(args)
  assert.equal(saved.files[0].output, 'Projects/Type.psd')
  assert.equal(saved.bytes,readFileSync(at('transfer.zip')).length)
  const reopened = run(['migrate', 'transfer.zip', '--dry-run'])
  assert.equal(reopened.archive.verified, 1)
  assert.equal(reopened.files[0].sha256, saved.files[0].sha256)
  assert.deepEqual(readFileSync(at('Type.psdt')),bytes)
  run(args, { error:'OUTPUT_EXISTS' })
  run([...args,'--dry-run'], { error:'INVALID_ARGUMENT' })
})

test('CLI preserves sixteen-bit PNG alpha through PSD and re-render', (t) => {
  const { at, run } = fixture(t)
  const data = Uint16Array.from({ length: 8 * 4 * 4 }, (_, i) => (i * 4091 + 5) % 65536)
  data[3] = 0
  writeFileSync(at('in.png'), encodePng({ width: 8, height: 4, data }))
  run(['apply', 'in.png', '--ops', '[]', '-o', 'image.psd'])
  const r = run(['render', 'image.psd', '--png-depth', '16', '--color-space', 'untagged', '-o', 'back.png'])
  assert.equal(r.depth, 16)
  assert.deepEqual(decodePng(readFileSync(at('back.png'))).data, data)
  run(['render', 'in.png', '--png-depth', '16', '-o', 'other.jpg'], { error: 'INVALID_ARGUMENT' })
  assert.equal(existsSync(at('other.jpg')), false)
})

test('CLI and MCP can edit native gradient map pins and align only the CMYK delivery copy', async (t) => {
  const { at, dir, run } = fixture(t)
  const input = 'inks.psd'
  const kind = 'gradient map'
  const stops = ['#e89d17', '#1b5a57', '#bbaadd'].map((color) => ({ color }))
  const ops = [{ op: 'adjustment', kind, gradient: { stops, name: 'Plate' } }]
  const result = run(['new', '--width', '72', '--height', '38', '--mode', 'CMYK', '--depth', '16',
    '--ops', JSON.stringify(ops), '-o', input])
  const raw = readFileSync(at(input))
  const expected = result.compatibility.photoshopInks
  assert.ok(expected.components > 0)
  const apply = ['apply', input, '--ops', '[]', '--photoshop-inks', '--photoshop-16']
  const dry = run([...apply, '--dry-run'])
  const aligned = run([...apply, '-o', 'copy.psd'])
  assert.deepEqual(dry.photoshopInks, expected)
  assert.deepEqual(aligned.photoshopInks, expected)
  assert.equal(aligned.compatibility.photoshopInks, undefined)
  assert.equal(aligned.sha256, dry.sha256)
  assert.deepEqual(run(['apply', 'copy.psd', '--ops', '[]', '--photoshop-inks', '--dry-run']).photoshopInks.entries, [])
  run([...apply, '-o', 'flat.psb', '--appearance'], { error: 'INVALID_ARGUMENT' })
  assert.ok(!existsSync(at('flat.psb')))
  const client = new Client({ name: 'map-press', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const call = (tool, args) => client.callTool({ name: 'photosuper_' + tool, arguments: args })
    const proof = await call('apply', { input, ops: [], photoshopInks: true, photoshop16: true, dryRun: true })
    assert.ok(!proof.isError, proof.content[0].text)
    assert.equal(proof.structuredContent.sha256, dry.sha256)
    const extracted = await call('gradients', { document: input, index: 0 })
    assert.ok(!extracted.isError, extracted.content[0].text)
    const { gradient } = extracted.structuredContent.mapExample
    assert.deepEqual(gradient.stops[1].nativeColor, result.layers[0].gradient.stops[1].nativeColor)
    gradient.stops[1].nativeColor.k = 17.36
    const change = {op:'editAdjustment',kind,id:result.layers[0].id,gradient}
    const edited = await call('apply', { input, ops: [change], output: 'edited.psb' })
    assert.ok(!edited.isError, edited.content[0].text)
    assert.equal(edited.structuredContent.layers[0].gradient.stops[1].nativeColor.k, 17.36)
    const invalid = await call('apply', { input, ops: [], photoshopInks: true, output: 'bad.tif' })
    assert.ok(invalid.isError && !existsSync(at('bad.tif')))
    assert.deepEqual(readFileSync(at(input)), raw)
  } finally {
    await client.close()
  }
})

test('CLI plans and saves Photoshop-compatible samples only for a 16-bit copy', (t) => {
  const { at, run } = fixture(t)
  const input = fileURLToPath(new URL('../validation/photoshop/cases/cmyk-16.psb', import.meta.url))
  const before = readFileSync(input)
  writeFileSync(at('master.psb'), before)
  const normal = ['apply', 'master.psb', '--ops', '[]']
  const options = [...normal, '--photoshop-16']
  const plan = run([...options, '--dry-run'])
  const result = run([...options, '-o', 'delivery.psb'])
  assert.equal(result.sha256, plan.sha256)
  assert.ok(result.photoshop16.layerSamples > 0)
  assert.deepEqual(plan.photoshop16, result.photoshop16)
  run([...options, '-o', 'delivery.tif'], { error: 'INVALID_ARGUMENT' })
  assert.equal(existsSync(at('delivery.tif')), false)
  assert.equal(run([...normal, '-o', 'ordinary.psb']).photoshop16, undefined)
  assert.deepEqual(readFileSync(at('master.psb')), before)
  assert.deepEqual(readFileSync(at('ordinary.psb')), before)
})

test('CLI previews a merged native-depth delivery without replacing the editable master', (t) => {
  const { at, run } = fixture(t)
  const ops = [{ op: 'adjustment', kind: 'vibrance', settings: { vibrance: 80 } }]
  const made = run(['new','--width','23','--height','21','--depth','32','--background','#839046',
    '--ops',JSON.stringify(ops),'-o','float.psd'])
  assert.equal(made.compatibility.photoshop[0].code, 'emptyAdjustment')
  const input = readFileSync(at('float.psd'))
  const args = ['apply', 'float.psd', '--ops', '[]', '--appearance']
  const preview = run([...args, '--dry-run', '--format', 'PSB'])
  const output = run([...args, '-o', 'appearance.psb'])
  assert.equal(preview.sha256, output.sha256)
  assert.equal(output.appearance.sourceLayers, 2)
  assert.equal(output.appearance.photoshop[0].kind, 'vibrance')
  assert.equal(output.depth, 32)
  assert.equal(output.layers.length, 1)
  assert(!output.compatibility.photoshop)
  run([...args, '-o', 'wrong.tif'], { error: 'INVALID_ARGUMENT' })
  assert(!existsSync(at('wrong.tif')))
  assert.deepEqual(readFileSync(at('float.psd')), input)
})

test('CLI previews and writes a different Photoshop version without touching the source', (t) => {
  const { at, run } = fixture(t)
  run([
    'new',
    '--width',
    '32',
    '--height',
    '19',
    '--depth',
    '16',
    '--background',
    '#999311',
    '-o',
    'asset.psd',
  ])
  const source = readFileSync(at('asset.psd'))
  const args = ['apply', 'asset.psd', '--ops', '[]']
  const plan = run([...args, '--dry-run', '--format', 'PSB'])
  assert.equal(plan.format, 'PSB')
  const result = run([...args, '-o', 'other.PSB'])
  assert.equal(result.sha256, plan.sha256)
  assert.equal(readFileSync(at('other.PSB')).readUInt16BE(4), 2)
  run([...args, '--format', 'PSD', '-o', 'wrong.psb'], { error: 'INVALID_ARGUMENT' })
  assert.ok(!existsSync(at('wrong.psb')))
  run(['apply', 'other.PSB', '--ops', '[]', '-o', 'copy.psd'])
  assert.deepEqual(source, readFileSync(at('copy.psd')))
  assert.deepEqual(source, readFileSync(at('asset.psd')))
})
test('CLI writes Photoshop EPS and DCS, reads the plate directory and handles DCS camera suffixes by signature', (t) => {
  const { at, run } = fixture(t)
  run(['new', '--width', '48', '--height', '32', '--background', '#1774a8', '-o', 'rgb.psd'])
  const args = ['eps', 'rgb.psd', '--settings', '{"format":"dcs2","convert":true,"preview":"tiff"}']
  const plan = run([...args, '--dry-run'])
  assert.equal(plan.verified, 4)
  assert.equal(plan.proof.process.limit, 300)
  assert.equal(plan.proof.inks.length, 4)
  assert.equal(
    run([...args, '--dry-run', '--ink-limit', '0', '--proof', 'total']).proof.process.over,
    48 * 32,
  )
  const exportInfo = run([...args, '-o', 'print.dcs'])
  assert.equal(plan.sha256, exportInfo.sha256)
  const list = run(['eps', 'print.dcs'])
  assert.equal(list.plates.length, 4)
  assert.equal(list.composite.mode, 'CMYK')
  assert.equal(run(['inspect', 'print.dcs']).format, 'DCS 2.0')
  const copy = run(['apply', 'print.dcs', '--ops', '[]', '-o', 'plates.psd'])
  assert.equal(copy.mode, 'CMYK')
  run(['eps', 'print.dcs', '--settings', '{"original":true}', '-o', 'copy.eps'])
  assert.deepEqual(readFileSync(at('copy.eps')), readFileSync(at('print.dcs')))
  run(['eps', 'rgb.psd', '--settings', '{"format":"dcs2files","convert":true}', '-o', 'flat.zip'])
  assert.equal(run(['inspect', 'flat.zip']).eps.archive, true)
  const placed = run([
    'apply',
    'rgb.psd',
    '--ops',
    '[{"op":"placeSmart","path":"copy.eps"}]',
    '-o',
    'placed.psd',
  ])
  assert.equal(placed.layers[0].smart.format, 'eps')
  run(['extract', 'placed.psd', '--id', String(placed.layers[0].id), '-o', 'embedded.eps'])
  assert.deepEqual(readFileSync(at('copy.eps')), readFileSync(at('embedded.eps')))
  run([...args, '--expect', '0'.repeat(64), '--dry-run'], { error: 'STALE_INPUT' })
  run([...args, '-o', 'bad.eps', '--dry-run'], { error: 'INVALID_ARGUMENT' })
  assert(!existsSync(at('bad.eps')))
})
test('CLI reads and writes PDF pages, sources, explicit copies and scoped placement', (t) => {
  const { at, run } = fixture(t)
  const make = run([
    'new',
    '--width',
    '120',
    '--height',
    '96',
    '--background',
    '#118822',
    '--format',
    'PDF',
    '-o',
    'seed.pdf',
  ])
  assert.equal(make.format, 'PDF')
  const list = run(['pdf', 'seed.pdf', '--text', '--limit', '1'])
  assert.equal(list.pages[0].layered, true)
  assert.equal(list.text, '')
  const search = run([
    'pdf', 'seed.pdf', '--ops',
    JSON.stringify([{ op: 'text', x: 8, y: 44, size: 14, color: '#ffffff', text: 'Look up 词' }]),
    '--settings', '{"searchable":true}', '-o', 'find.pdf',
  ])
  assert.deepEqual(search.pages[0].searchable, { layers: 1, skipped: 0, characters: 9 })
  assert.equal(run(['pdf', 'find.pdf', '--text']).text.trim(), 'Look up 词')
  const apply = ['apply', 'seed.pdf', '--ops', '[]']
  run([...apply, '-o', 'same.pdf'])
  assert.deepEqual(readFileSync(at('same.pdf')), readFileSync(at('seed.pdf')))
  const clone = run([...apply, '--pdf', '{"mode":"page","resolution":144}', '-o', 'render.psd'])
  assert.deepEqual([clone.width, clone.height], [240, 192])
  const print = run([
    'pdf',
    '--inputs',
    '[{"input":"seed.pdf"},{"input":"render.psd"}]',
    '--settings',
    '{"layers":true,"attach":true}',
    '-o',
    'book.pdf',
  ])
  assert.equal(print.count, 2)
  assert.equal(run(['pdf', 'book.pdf', '--page', '2']).pages[0].attachment, true)
  const replace = run([
    'apply',
    'seed.pdf',
    '--ops',
    '[{"op":"placeSmart","path":"book.pdf","pdf":{"page":2}}]',
    '--pdf-export',
    '{"layers":true}',
    '-o',
    'nested.pdf',
  ])
  assert.equal(replace.layers[0].smart.pdf.page, 2)
  run(['pdf', 'book.pdf', '--expect', '0'.repeat(64)], { error: 'STALE_INPUT' })
  run([...apply, '--pdf-export', '{"layers":false}', '-o', 'flat.pdf'], { error: 'INVALID_ARGUMENT' })
  run(['pdf', 'book.pdf', '-o', 'repeat.pdf', '--dry-run'], { error: 'INVALID_ARGUMENT' })
  run(['apply', 'render.psd', '--ops', '[]', '--pdf', '{"mode":"page"}', '--dry-run'], {
    error: 'INVALID_ARGUMENT',
  })
  assert.ok(!existsSync(at('flat.pdf')))
})

test('CLI validates JSON and dimensions, requires an explicit MCP root', (t) => {
  const { run, at } = fixture(t)
  assert.equal(run(['schema']).type, 'array')
  assert.equal(run(['schema', '--op', 'text']).properties.text.type, 'string')
  assert.equal(run(['operations', '--op', 'move']).example.at(-1).op, 'move')
  assert.ok(run(['operations', '--query', '高斯模糊']).matches.some((r) => r.op === 'smartFilter'))
  assert.equal(run(['operations', '--op', 'text', '--field', 'color']).schema.type, 'string')
  assert.match(run(['operations', '--op', 'editShape', '--field', 'dashes']).schema.description, /dashPreview/)
  run(['operations', '--op', '__proto__'], { error: 'INVALID_ARGUMENT' })
  run(['mcp'], { error: 'INVALID_ROOT' })
  const args = ['new', '--width', '32', '--height', '24', '-o', 'test.psd', '--ops']
  run([...args, '{'], { error: 'INVALID_JSON' })
  run([...args, '[{"op":"layer","unknown":true}]'], { error: 'INVALID_ARGUMENT' })
  run([...args, '[{"op":"move","id":"$1","x":0,"y":0}]'], { error: 'INVALID_REFERENCE' })
  run(['new', '--width', '12000', '--height', '10000', '-o', 'test.psd'], { error: 'INVALID_SIZE' })
  assert.ok(!existsSync(at('test.psd')))
})

test('CLI creates, verifies, edits and renders a PSD without clobbering the source', async (t) => {
  const { run, at } = fixture(t)
  const file = '示例 文件.psd'
  const ops = [
    { op: 'rect', x: 6, y: 4, width: 48, height: 24, color: '#2551cf' },
    { op: 'set', id: '$1', name: '蓝色' },
    { op: 'set', id: '$base', name: '底色' },
  ]
  writeFileSync(at('ops.json'), JSON.stringify(ops))
  const created = run([
    'new',
    '--width',
    '64',
    '--height',
    '32',
    '--background',
    '#ffffff',
    '--ops',
    '@ops.json',
    '-o',
    file,
  ])
  const first = run(['inspect', file])
  assert.equal(first.sha256, created.sha256)
  const checked = run(['inspect', file, '--migration', '--roundtrip'])
  assert.equal(checked.migration.stats.layers, 2)
  assert.equal(checked.roundtrip.engine, 'PhotoSuper')
  assert.equal(checked.roundtrip.structure.count, 0)
  assert.equal(checked.roundtrip.metrics.max, 0)
  assert.equal(first.roundtrip, undefined)
  assert.deepEqual(
    first.layers.map((l) => l.name),
    ['蓝色', '底色'],
  )
  assert.equal(first.compatibility.editable, true)
  const source = readFileSync(at(file))

  const copy = run(['apply', file, '--ops', '[]', '-o', 'copy.psd'])
  assert.equal(copy.sha256, first.sha256)
  assert.deepEqual(readFileSync(at('copy.psd')), source)
  const args = ['apply', file, '--ops', '-', '-o', 'edit.psd']
  const input = JSON.stringify([{ op: 'set', id: first.layers[0].id, name: '透明蓝', opacity: 0.5 }])
  run([...args, '--expect', '0'.repeat(64)], { input, error: 'STALE_INPUT' })
  assert.ok(!existsSync(at('edit.psd')))
  const preview = run([...args, '--dry-run'], { input })
  assert.equal(preview.dryRun, true)
  assert.equal(preview.layers[0].name, '透明蓝')
  assert.ok(!existsSync(at('edit.psd')))
  const edited = run([...args, '--expect', first.sha256], { input })
  assert.notEqual(edited.sha256, first.sha256)
  assert.equal(edited.layers[0].name, '透明蓝')
  assert.ok(Math.abs(edited.layers[0].opacity - 0.5) <= 1 / 255)
  run(args, { input, error: 'OUTPUT_EXISTS' })
  run(['apply', file, '--ops', '[]', '-o', file], { error: 'OUTPUT_EXISTS' })
  assert.deepEqual(readFileSync(at(file)), source)

  const render = run(['render', file, '--max-size', '32', '-o', 'preview.png'])
  assert.deepEqual([render.width, render.height], [32, 16])
  const image = await loadImage(readFileSync(at('preview.png')))
  const ctx = createCanvas(32, 16).getContext('2d')
  ctx.drawImage(image, 0, 0)
  assert.deepEqual([...ctx.getImageData(12, 8, 1, 1).data], [37, 81, 207, 255])
  assert.deepEqual([...ctx.getImageData(0, 0, 1, 1).data], [255, 255, 255, 255])
})

test('CLI TIFF page listing, explicit extraction, page edits and non-overwriting books', (t) => {
  const { run, at } = fixture(t)
  const a = run([
    'new',
    '--width',
    '16',
    '--height',
    '12',
    '--background',
    '#123456',
    '--format',
    'TIFF',
    '-o',
    'a.tif',
  ])
  assert.equal(a.format, 'TIFF')
  const b = run(['new', '--width', '28', '--height', '14', '--depth', '16', '-o', 'b.psd'])
  const files = [
    { input: 'a.tif', name: '01', expect: a.sha256 },
    { input: 'b.psd', name: '02', expect: b.sha256 },
  ]
  const args = [
    'tiff',
    '--inputs',
    JSON.stringify(files),
    '--tiff',
    '{"byteOrder":"little","layout":"planar","compression":"lzw"}',
  ]
  const trial = run([...args, '--dry-run'])
  assert.equal(trial.dryRun, true)
  assert.deepEqual(
    trial.pages.map((x) => [x.width, x.bits, x.name]),
    [
      [16, 8, '01'],
      [28, 16, '02'],
    ],
  )
  const book = run([...args, '-o', 'book.tiff'])
  assert.equal(book.sha256, trial.sha256)
  run([...args, '-o', 'book.tiff'], { error: 'OUTPUT_EXISTS' })
  assert.deepEqual(run(['tiff', 'book.tiff']).pages, trial.pages)
  assert.equal(run(['inspect', 'book.tiff', '--page', '2']).width, 28)
  const only = run(['apply', 'book.tiff', '--page', '2', '--ops', '[]', '-o', 'page.tif'])
  assert.equal(only.width, 28)
  assert.equal(only.tiff.pages, 1)
  const both = run(['apply', 'book.tiff', '--ops', '[]', '-o', 'same.tif'])
  assert.equal(both.sha256, book.sha256)
  assert.deepEqual(readFileSync(at('book.tiff')), readFileSync(at('same.tif')))
  const changed = run([
    'apply',
    'book.tiff',
    '--page',
    '2',
    '--ops',
    '[{"op":"layer","name":"书页"}]',
    '-o',
    'edited.psd',
  ])
  assert.equal(changed.format, 'PSD')
  assert.equal(changed.layers[0].name, '书页')
  run(['apply', 'book.tiff', '--tiff', '{"tileSize":42}', '--ops', '[]', '-o', 'bad.tif'], {
    error: 'INVALID_ARGUMENT',
  })
  run(['inspect', 'b.psd', '--page', '2'], { error: 'INVALID_ARGUMENT' })
  run(['tiff', '--inputs', JSON.stringify([{ input: 'a.tif', expect: b.sha256 }]), '--dry-run'], {
    error: 'STALE_INPUT',
  })
  assert.ok(!existsSync(at('bad.tif')))
})

test('CLI dry run exercises strokes, selections, masks and layer groups', (t) => {
  const { run } = fixture(t)
  const selection = { x: 4, y: 5, width: 25, height: 30 }
  const ops = [
    { op: 'fill', id: '$base', color: '#ffffff' },
    { op: 'gradient', id: '$base', color: '#ffffff', end: '#000000', line: [0, 0, 64, 64], selection },
    { op: 'layer', name: 'Brush' },
    {
      op: 'stroke',
      id: '$3',
      points: [
        [0, 0],
        [63, 63],
      ],
      size: 4,
      color: '#ff0000',
    },
    { op: 'clear', id: '$3', selection },
    { op: 'filter', id: '$3', filter: 'invert' },
    { op: 'resizeLayer', id: '$3', ...selection },
    { op: 'mask', id: '$3', ...selection },
    { op: 'text', text: 'Sample', x: 0, y: 17, size: 14 },
    { op: 'group', ids: ['$3', '$9'], name: 'Group' },
  ]
  const info = run(['new', '--width', '64', '--height', '64', '--ops', JSON.stringify(ops), '--dry-run'])
  assert.equal(info.dryRun, true)
  assert.equal(info.layers[0].name, 'Group')
  const [title, brush] = info.layers[0].children
  assert.equal(title.text, 'Sample')
  assert.equal(brush.hasMask, true)
  assert.equal(brush.width, 25)
})

const paragraph = {
  op: 'text', x: 5, y: 10, text: 'Room 1\nRoom 2\nRoom 3', font: 'ArialMT', size: 24,
  shape: 'box', boxWidth: 132, boxHeight: 40,
}
test('CLI paragraph fit dry-run and discoverable options', (t) => {
  const { run } = fixture(t)
  const guide = run(['operations', '--op', 'editText', '--field', 'fitBox'])
  assert.deepEqual(guide.schema.enum, ['height', 'shrink', 'error'])
  const out = run(['new', '--width', '152', '--height', '136', '--ops',
    JSON.stringify([{ ...paragraph, fitBox: 'height', kernMode: 'optical' }]), '--dry-run'])
  const t1 = out.layers[0].typography
  assert.ok(t1.box[3] > 40 && !t1.overset)
  assert.equal(t1.size, 24)
  assert.equal(t1.kernMode, 'optical')
  const kernGuide = run(['operations', '--op', 'editText', '--field', 'kernMode'])
  assert.deepEqual(kernGuide.schema.enum, ['metrics', 'optical', 'manual'])
})

test('MCP stdio advertises tools, previews pixels and confines reads and writes to root', async (t) => {
  const { at } = fixture(t)
  const root = at('project')
  mkdirSync(root)
  const src = createCanvas(16, 12)
  src.getContext('2d').fillRect(1, 1, 10, 10)
  writeFileSync(at('outside.png'), src.toBuffer('image/png'))
  writeFileSync(join(root, 'asset.png'), src.toBuffer('image/png'))
  if (process.platform !== 'win32') {
    symlinkSync(at('outside.png'), join(root, 'link.png'))
    symlinkSync(at('.'), join(root, 'external'))
  }
  const client = new Client({ name: 'integration-test', version: '1.0.0' })
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry, 'mcp', '--root', root],
  })
  t.after(() => client.close())
  await client.connect(transport)
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    'photosuper_action',
    'photosuper_animate',
    'photosuper_apply',
    'photosuper_batch',
    'photosuper_brushes',
    'photosuper_combine',
    'photosuper_compare',
    'photosuper_duotone',
    'photosuper_eps',
    'photosuper_export',
    'photosuper_extract',
    'photosuper_faces',
    'photosuper_filters',
    'photosuper_gradients',
    'photosuper_hdr',
    'photosuper_inpaint',
    'photosuper_inspect',
    'photosuper_large',
    'photosuper_lut',
    'photosuper_measure',
    'photosuper_metadata',
    'photosuper_migrate',
    'photosuper_new',
    'photosuper_objects',
    'photosuper_operations',
    'photosuper_package',
    'photosuper_patterns',
    'photosuper_pdf',
    'photosuper_profiles',
    'photosuper_raw',
    'photosuper_render',
    'photosuper_selection',
    'photosuper_shortcuts',
    'photosuper_styles',
    'photosuper_table',
    'photosuper_tiff',
    'photosuper_tone',
    'photosuper_variables',
  ])
  const call = (tool, args) => client.callTool({ name: 'photosuper_' + tool, arguments: args })
  assert.ok(Buffer.byteLength(JSON.stringify(tools)) < 50000)
  {
    const made = await call('new', { width: 41, height: 22, mode: 'Grayscale', depth: 16,
      background: '#998866', output: 'look.psd', ops: [{ op: 'adjustment', kind: 'vibrance' }] })
    assert(!made.isError, made.content[0].text)
    assert.equal(made.structuredContent.compatibility.photoshop[0].kind,'vibrance')
    const copy = { input: 'look.psd', appearance: true, photoshop16: true, ops: [] }
    const trial = await call('apply', { ...copy, dryRun: true })
    assert(!trial.isError, trial.content[0].text)
    assert.equal(trial.content[1].type, 'image')
    const actual = await call('apply', { ...copy, output: 'merged.psd' })
    assert(!actual.isError, actual.content[0].text)
    assert.equal(actual.structuredContent.sha256, trial.structuredContent.sha256)
    assert.equal(actual.structuredContent.appearance.sourceLayers, 2)
    assert.equal(actual.structuredContent.layers.length, 1)
    assert.equal((await call('inspect', {input:'look.psd'})).structuredContent.layers.length, 2)
  }
  {
    const made = await call('new', {
      width: 152, height: 136, output: 'frame.psd', ops: [paragraph],
    })
    assert(!made.isError, made.content[0].text)
    const item = made.structuredContent.layers[0]
    assert.equal(item.typography.overset, true)
    const request = (fitBox, dryRun) => call('apply', {
      input: 'frame.psd', ops: [{ op: 'editText', id: item.id, fitBox, kerning: 40,
        spans: [{ start: 5, end: 6, kernMode: 'optical' }] }], dryRun,
      ...(dryRun ? {} : { output: 'fitted.psd' }),
    })
    assert.ok((await request('error', true)).isError)
    const preview = await request('shrink', true)
    assert(!preview.isError, preview.content[0].text)
    assert.equal(preview.content[1].type, 'image')
    const saved = await request('shrink', false)
    assert(!saved.isError, saved.content[0].text)
    const result = saved.structuredContent.layers[0].typography
    assert.ok(!result.overset && result.size < 24)
    assert.deepEqual(result.box, [0, 0, 132, 40])
    assert.equal(result.size, preview.structuredContent.layers[0].typography.size)
    assert.equal(result.kernMode, 'manual')
    assert.equal(result.kerning, 40)
    const fitted = await call('inspect', { input: 'fitted.psd' })
    assert.equal(fitted.structuredContent.layers[0].typography.kerning, 40)
  }
  {
    const input = 'Example.pdd'
    writeFileSync(join(root, input), readFileSync('validation/photoshop/cases/type.psd'))
    const dry = await call('migrate',{inputs:[input],dryRun:true})
    assert.equal(dry.structuredContent.summary.copies,1)
    assert.equal(dry.structuredContent.files[0].unchanged,true)
    const save = {inputs:[input],previews:true,output:'archive.zip'}
    const copy = await call('migrate',save)
    assert.equal(copy.structuredContent.summary.thumbnails,1)
    assert.equal(copy.structuredContent.output, 'archive.zip')
    const again = await call('migrate', { inputs:['archive.zip'], dryRun:true })
    assert.equal(again.structuredContent.archive.verified,1)
    assert((await call('migrate',save)).isError)
    for (const part of [{inputs:['../external.psd']},{assets:['../outside.png']},{preset:'../outside.json'}]){
      const blocked = await call('migrate',{inputs:[input],dryRun:true,...part})
      assert.equal(blocked.structuredContent.error.code,'OUTSIDE_ROOT')
    }
  }
  {
    const file = await call('render', {
      input: 'asset.png', output: 'web.jpg', jpeg: { sampling: '420', progressive: true, quality: 87 },
    })
    assert.equal(file.structuredContent.quality, 87)
    assert.equal(file.structuredContent.sampling, '420')
    assert.equal(decodeJpeg(readFileSync(join(root, 'web.jpg'))).progressive, true)
  }
  {
    const file = await call('render', { input: 'asset.png', output: 'alpha16.png', pngDepth: 16 })
    assert.equal(file.structuredContent?.depth, 16)
    assert.equal(decodePng(readFileSync(join(root, 'alpha16.png'))).depth, 16)
  }
  {
    const guide = (await call('shortcuts', {})).structuredContent
    assert.ok(guide.settings.properties.bindings)
    const patch = { bindings: { palette: ['Mod+P', 'F11'] } }
    const request = { settings: patch, query: 'palette', output: 'my-keys.kys' }
    const saved = await call('shortcuts', request)
    assert.ok(saved.structuredContent?.export.sha256)
    assert((await call('shortcuts', request)).isError)
    const read = (await call('shortcuts', { input: 'my-keys.kys', query: 'palette' })).structuredContent
    assert.deepEqual(read.items.find((r) => r.id === 'palette').keys, patch.bindings.palette)
    assert((await call('shortcuts', { settings: { bindings: { unknown: ['F6'] } } })).isError)
  }
  {
    const guide = (await call('variables', {})).structuredContent
    assert.ok(guide.settings.properties.textFit)
    const made = await call('new', {
      width: 240,
      height: 125,
      output: 'template.psd',
      ops: [
        { op: 'text', text: 'Coast', x: 8, y: 50, size: 26 },
        { op: 'variable', action: 'define', id: '$1', name: 'Title', type: 'text' },
        { op: 'variable', action: 'define', id: 1, name: 'Paper', type: 'pixel' },
        {
          op: 'dataSet',
          action: 'set',
          name: 'Card',
          values: { Title: 'Long Beach', Paper: '../outside.png' },
        },
      ],
    })
    assert(!made.isError, made.content[0].text)
    const template = await call('variables', { input: 'template.psd' })
    assert.equal(template.structuredContent.sets[0].values.Paper, '../outside.png')
    const batch = {
      input: 'template.psd',
      settings: { sets: ['Card'], format: 'psb', textFit: 'shrink' },
      dryRun: true,
    }
    assert((await call('variables', batch)).isError)
    batch.settings.assets = [{ key: '../outside.png', input: '../outside.png' }]
    assert((await call('variables', batch)).isError)
    batch.settings.assets[0].input = 'asset.png'
    const proof = await call('variables', batch)
    assert(!proof.isError, proof.content[0].text)
    assert.equal(proof.content[1].type, 'image')
    assert(proof.structuredContent.files[0].textLayout[0].scale < 1)
    const exported = await call('variables', { ...batch, dryRun: false, output: 'versions.zip' })
    assert(!exported.isError, exported.content[0].text)
    assert.equal(readFileSync(join(root, 'versions.zip')).readUInt16BE(0), 0x504b)
  }
  {
    const guide = (await call('hdr', {})).structuredContent
    assert.ok(guide.settings.properties.write)
    const light = await call('hdr', {
      input: 'asset.png',
      settings: { write: { compression: 'piz' } },
      output: 'scene.exr',
    })
    assert.equal(light.structuredContent.outputInfo.parts[0].compression, 'piz')
    const info = await call('hdr', { input: 'scene.exr', info: true })
    assert.equal(info.structuredContent.parts[0].display.width, 16)
    const lightEdit = await call('hdr', {
      input: 'scene.exr',
      expect: info.structuredContent.inputSha256,
      settings: { read: { embed: true } },
      dryRun: true,
    })
    assert.equal(lightEdit.structuredContent.lightSource.settings.embed, true)
    assert.equal(lightEdit.content[1].type, 'image')
    assert.ok(
      (await call('hdr', { input: 'scene.exr', settings: { write: { compression: 'bad' } }, dryRun: true }))
        .isError,
    )
    assert.ok((await call('hdr', { input: '../outside.png', output: 'escape.exr' })).isError)
  }
  {
    const guide = (await call('lut', {})).structuredContent
    assert.ok(guide.settings.properties.samples)
    const grade = await call('lut', {
      input: 'asset.png',
      ops: [{ op: 'adjustment', kind: 'invert' }],
      settings: { grid: 3, samples: [[0.25, 0.6, 0.5]] },
      output: 'invert.cube',
    })
    assert.equal(grade.structuredContent.samples[0].output[0], 0.75)
    assert.equal(grade.content[1].type, 'image')
    const inspect = await call('lut', { library: 'invert.cube' })
    assert.equal(inspect.structuredContent.source.kind, '3d')
    const op = inspect.structuredContent.example
    const copy = await call('apply', { input: 'asset.png', ops: [op], output: 'grade.psd' })
    assert.ok(copy.structuredContent.sha256)
    const item = await call('lut', { input: 'grade.psd', id: 2, original: true, output: 'again.cube' })
    assert.equal(item.structuredContent.original.sha256, grade.structuredContent.sha256)
    for (const args of [
      { library: '../invert.cube' },
      { input: 'grade.psd', settings: { grid: 400 } },
      { input: 'grade.psd', settings: { bad: true } },
      { library: 'invert.cube', output: 'again.cube' },
      { input: 'grade.psd', id: 2, original: true, output: 'wrong.icc' },
    ])
      assert.ok((await call('lut', args)).isError)
  }
  const multi = await call('combine', {})
  assert.equal(multi.structuredContent.methods.hdr, '合并到 HDR Pro')
  const panoramaInput = [{ input: 'asset.png' }, { input: 'asset.png', name: '帧 2' }]
  const stacked = await call('combine', {
    inputs: panoramaInput,
    settings: { method: 'statistics', stack: { mode: 'mean' } },
    dryRun: true,
  })
  assert.equal(stacked.structuredContent.combination.stack.mode, 'mean')
  assert.equal(stacked.content[1].type, 'image')
  assert.equal(stacked.structuredContent.combination.sources[1].name, '帧 2')
  const badMerge = await call('combine', {
    inputs: panoramaInput,
    settings: { method: 'hdr', hdr: { ghosts: true } },
    dryRun: true,
  })
  assert.equal(badMerge.isError, true)
  assert.equal(
    (await call('combine', { inputs: [panoramaInput[0], { input: '../outside.png' }], dryRun: true }))
      .isError,
    true,
  )
  const trial = await call('apply', { input: 'asset.png', ops: [], format: 'PSB', dryRun: true })
  assert.equal(trial.structuredContent.format, 'PSB')
  assert.equal(trial.content[1].type, 'image')
  const actual = await call('apply', { input: 'asset.png', ops: [], output: 'version.psb' })
  assert.equal(actual.structuredContent.format, 'PSB')
  const reverse = await call('apply', { input: 'version.psb', ops: [], output: 'version.psd' })
  assert.equal(reverse.structuredContent.format, 'PSD')
  const directory = await call('large', { input: 'version.psb', checksum: true })
  assert.equal(directory.structuredContent.width, 16)
  const region = await call('large', {
    input: 'version.psb',
    region: [2, 2, 8, 6],
    ops: [{ op: 'rect', width: 4, height: 2, x: 0, y: 0, color: '#33705a' }],
    writeBack: true,
    dryRun: true,
    expect: directory.structuredContent.inputSha256,
  })
  assert.equal(region.structuredContent.change.kind, 'smart')
  assert.equal(region.content[1].type, 'image')
  const blocked = await call('large', { input: '../outside.psb' })
  assert.ok(blocked.isError)
  writeFileSync(join(root, 'chart.dng'), rawFixture())
  const rawPreview = await call('raw', {
    input: 'chart.dng',
    settings: { exposure: 0.5, embedOriginal: true },
    dryRun: true,
  })
  assert.ok(!rawPreview.isError, JSON.stringify(rawPreview.content[0]))
  assert.equal(rawPreview.structuredContent.layers[0].smart.raw.filename, 'chart.dng')
  assert.equal(rawPreview.content[1].type, 'image')
  assert.equal((await call('raw', { input: 'chart.dng', xmp: '../file.xmp' })).isError, true)
  const tableSource = await call('new', {
    width: 20,
    height: 12,
    background: '#336699',
    ops: [{ op: 'convertMode', mode: 'Indexed', flatten: true, paletteMethod: 'exact' }],
    output: 'pal.psd',
  })
  assert.equal(tableSource.structuredContent.mode, 'Indexed')
  const epsRun = await call('eps', {
    input: 'pal.psd',
    settings: { format: 'dcs2', convert: true },
    dryRun: true,
  })
  assert.ok(!epsRun.isError, JSON.stringify(epsRun.content))
  assert.equal(epsRun.structuredContent.verified, 4)
  assert.equal(epsRun.content[1].type, 'image')
  assert.equal(epsRun.structuredContent.proof.inks.length, 4)
  const safe = await call('eps', { input: 'asset.png', settings: { encoding: 'hex' }, output: 'asset.eps' })
  assert.equal(safe.structuredContent.verified, 3)
  const epsCatalog = await call('eps', { input: 'asset.eps' })
  assert.equal(epsCatalog.structuredContent.composite.encoding, 'hex')
  assert.equal(
    (await call('eps', { input: 'asset.eps', settings: { format: 'unknown' }, dryRun: true })).isError,
    true,
  )
  const pages = [
    { input: 'pal.psd', name: '调色板' },
    { input: 'asset.png', name: '图像' },
  ]
  const pdfCatalog = await call('pdf', { inputs: pages, settings: { attach: true }, output: 'print.pdf' })
  assert.ok(!pdfCatalog.isError, JSON.stringify(pdfCatalog.content))
  assert.equal(pdfCatalog.structuredContent.count, 2)
  const pdfList = await call('pdf', { input: 'print.pdf', page: 2, text: true })
  assert.ok(!pdfList.isError, JSON.stringify(pdfList.content))
  assert.equal(pdfList.structuredContent.pages[0].attachment, true)
  const pdfTrial = await call('apply', {
    input: 'print.pdf',
    page: 2,
    pdf: { mode: 'smart' },
    ops: [{ op: 'layer', name: '审核' }],
    pdfExport: { layers: true },
    dryRun: true,
  })
  assert.ok(!pdfTrial.isError, JSON.stringify(pdfTrial.content))
  assert.equal(pdfTrial.structuredContent.format, 'PDF')
  assert.equal(pdfTrial.structuredContent.layers[0].name, '审核')
  assert.ok((await call('pdf', { inputs: [{ input: '../outside.png' }], output: 'denied.pdf' })).isError)
  const book = await call('tiff', {
    inputs: pages,
    output: 'print.tif',
    tiff: { compression: 'lzw', tileSize: 32 },
  })
  assert.ok(!book.isError, JSON.stringify(book.content))
  assert.deepEqual(
    book.structuredContent.pages.map((p) => p.width),
    [20, 16],
  )
  const listed = await call('tiff', { input: 'print.tif' })
  assert.deepEqual(listed.structuredContent.pages, book.structuredContent.pages)
  const imagePage = await call('inspect', { input: 'print.tif', page: 2 })
  assert.equal(imagePage.structuredContent.tiff.name, '图像')
  const trialPage = await call('apply', {
    input: 'print.tif',
    page: 2,
    ops: [{ op: 'layer', name: 'AI' }],
    tiff: { layout: 'planar' },
    dryRun: true,
  })
  assert.equal(trialPage.structuredContent.layers[0].name, 'AI')
  assert.equal(trialPage.structuredContent.tiff.pages, 1)
  assert.equal(trialPage.structuredContent.tiff.planar, true)
  assert.ok((await call('tiff', { inputs: [{ input: '../outside.png' }], output: 'bad.tif' })).isError)
  assert.ok(!existsSync(join(root, 'bad.tif')))
  const ruler = await call('measure', {
    input: 'pal.psd',
    kind: 'ruler',
    points: [
      { x: 1, y: 1 },
      { x: 4, y: 5 },
    ],
    scale: { pixels: 10, length: 1, units: 'cm' },
  })
  assert(!ruler.isError, JSON.stringify(ruler.content[0]))
  assert.equal(ruler.structuredContent.rows[0].length, 0.5)
  const log = await call('measure', {
    input: 'pal.psd',
    kind: 'notes',
    ops: [{ op: 'note', action: 'add', x: 0, y: 0, text: 'proof' }],
    output: 'observations.csv',
  })
  assert(!log.isError, JSON.stringify(log.content[0]))
  assert.match(readFileSync(join(root, 'observations.csv'), 'utf8'), /proof/)
  assert((await call('measure', { input: 'pal.psd', kind: 'notes', output: '../invalid.csv' })).isError)
  const metadataCatalog = await call('metadata', {})
  assert.equal(metadataCatalog.structuredContent.fields.title.tag, 'dc:title')
  const metadata = await call('metadata', {
    input: 'pal.psd',
    ops: [
      {
        op: 'metadata',
        fields: { title: '文档', keywords: ['$base'] },
        gps: { latitude: 0, longitude: 123 },
      },
    ],
    output: 'tagged.psd',
  })
  assert(!metadata.isError, JSON.stringify(metadata.content[0]))
  assert.equal(metadata.structuredContent.fields.title, '文档')
  assert.equal(metadata.structuredContent.hasGps, true)
  assert.equal(metadata.structuredContent.gps, undefined)
  const geo = await call('metadata', { input: 'tagged.psd', gps: true })
  assert.equal(geo.structuredContent.gps.longitude, 123)
  assert.equal(geo.structuredContent.fields.keywords[0], '$base')
  assert((await call('metadata', { input: 'tagged.psd', template: '../test.xmp', dryRun: true })).isError)
  assert(
    (await call('metadata', { input: 'tagged.psd', ops: [{ op: 'delete', id: 1 }], dryRun: true })).isError,
  )
  const table = await call('table', { document: 'pal.psd', output: 'samples.act' })
  assert.deepEqual(table.structuredContent.colors, ['#336699'])
  assert.deepEqual(
    (await call('table', { library: 'samples.act' })).structuredContent.colors,
    table.structuredContent.colors,
  )
  assert.ok((await call('table', { library: '../samples.act' })).isError)
  const sep = await call('new', {
    width: 15,
    height: 9,
    background: '#35426a',
    ops: [{ op: 'convertMode', mode: 'Duotone', flatten: true }],
    output: 'inks.psd',
  })
  assert.equal(sep.structuredContent.mode, 'Duotone')
  const inkPreset = await call('duotone', { document: 'inks.psd', output: 'warm.ado' })
  assert.equal(inkPreset.structuredContent.inks.length, 2)
  assert.deepEqual(
    (await call('duotone', { library: 'warm.ado' })).structuredContent.inks,
    inkPreset.structuredContent.inks,
  )
  assert.ok((await call('duotone', { library: '../warm.ado' })).isError)
  const help = await call('operations', { op: 'set', field: 'opacity' })
  assert.equal(help.structuredContent.schema.maximum, 1)
  const dashHelp = await call('operations', { op: 'shape', field: 'dashes' })
  assert.match(dashHelp.structuredContent.schema.description, /dashPreview/)
  const patternOp = {
    op: 'shape', kind: 'rectangle', x: 8, y: 8, width: 80, height: 56, strokeColor: '#ffffff', strokeWidth: 3,
  }
  const patterned = await call('new', {
    width: 96,
    height: 72,
    dryRun: true,
    ops: [{ ...patternOp, dashes: [3, 8, 0, 9] }],
  })
  const vector = patterned.structuredContent.layers.find((l) => l.vector).vector
  assert.deepEqual(vector.dashes, [3, 8, 0, 9])
  assert.deepEqual(vector.dashPreview.pattern, [3, 17])
  assert.equal(vector.dashPreview.period, 20)
  const invalidDashes = await call('new', {
    width: 96,
    height: 72,
    dryRun: true,
    ops: [{ ...patternOp, dashes: [0, 0] }],
  })
  assert.ok(invalidDashes.isError)
  const demo = await call('operations', { op: 'editText' })
  const played = await call('new', {
    width: 320,
    height: 200,
    ops: demo.structuredContent.example,
    dryRun: true,
  })
  assert.equal(played.structuredContent.layers[0].text, 'Studio')
  const errorOp = await call('new', {
    width: 20,
    height: 20,
    output: 'bad-action.psd',
    ops: [{ op: 'layer', opacity: 3 }],
  })
  assert.equal(errorOp.isError, true)
  assert.match(errorOp.content[0].text, /opacity/)
  assert.ok(!existsSync(join(root, 'bad-action.psd')))
  const input = 'project.psd'
  const made = await call('new', {
    output: input,
    width: 80,
    height: 40,
    ops: [
      { op: 'image', path: 'asset.png', name: 'Asset' },
      { op: 'text', text: 'Hello', size: 12, x: 2, y: 20 },
    ],
  })
  assert.ok(!made.isError, made.content[0].text)
  const info = await call('inspect', { input })
  assert.equal(info.structuredContent.layers[0].text, 'Hello')
  const woven = await call('apply', {
    input,
    output: 'tiles.psd',
    ops: [
      { op: 'pattern', action: 'define', name: 'Fabric', selection: { x: 0, y: 0, width: 11, height: 10 } },
      { op: 'patternLayer', patternId: '@last', scale: 1.5, angle: 35 },
    ],
  })
  assert.ok(!woven.isError, JSON.stringify(woven.content[0]).slice(0, 200))
  const library = await call('patterns', { document: 'tiles.psd', output: 'proof.pat' })
  assert.equal(library.structuredContent.patterns[0].name, 'Fabric')
  const tile = await call('patterns', { library: 'proof.pat', index: 0 })
  assert.equal(tile.structuredContent.patterns[0].width, 11)
  assert.ok(tile.content.some((c) => c.type === 'image'))
  const badLibrary = await call('patterns', { library: '../outside.pat' })
  assert.equal(badLibrary.isError, true)
  {
    const styled = await call('apply', {
      input: 'tiles.psd',
      output: 'styled.psd',
      ops: [
        { op: 'effect', id: '$base', kind: 'stroke', patternId: '@last', scale: 0.92, size: 6 },
        { op: 'effect', id: '$base', kind: 'bevel', useShape: true, soften: 2 },
      ],
    })
    assert.ok(!styled.isError, styled.content[0].text)
    const preset = await call('styles', { document: 'styled.psd', output: 'woven.asl' })
    assert.equal(preset.structuredContent.patterns, 1)
    const sample = await call('styles', { library: 'woven.asl', index: 0 })
    assert.ok(sample.content.some((c) => c.type === 'image'))
    const applied = await call('apply', {
      input,
      output: 'scripted.psd',
      ops: [sample.structuredContent.example],
    })
    assert.ok(!applied.isError, applied.content[0].text)
    const imported = await call('styles', { document: 'scripted.psd' })
    assert.deepEqual(imported.structuredContent.styles[0].effects, preset.structuredContent.styles[0].effects)
    assert.equal((await call('styles', { library: '../outside.asl' })).isError, true)
  }
  {
    const extracted = await call('gradients', { document: 'tiles.psd', sample: 4, output: 'sampled.grd' })
    assert.ok(!extracted.isError, extracted.content[0]?.text)
    assert.equal(extracted.structuredContent.mapExample.kind, 'gradient map')
    const mapped = await call('apply', {
      input: 'tiles.psd',
      ops: [extracted.structuredContent.mapExample],
      output: 'mapped.psd',
    })
    assert.ok(!mapped.isError, mapped.content[0]?.text)
    const mapping = await call('gradients', { document: 'mapped.psd' })
    assert.ok(mapping.structuredContent.gradients.some((g) => g.source === 'gradient map'))
    assert.ok((await call('gradients', { document: '../outside.png' })).isError)
    assert.ok((await call('gradients', { document: 'tiles.psd', sample: 70 })).isError)
    const blank = await call('new', {
      width: 20,
      height: 12,
      background: '#2ccc2c',
      output: 'green-input.psd',
    })
    assert.ok(!blank.isError, blank.content[0].text)
    const main = await call('tone', {
      input: 'green-input.psd',
      colors: true,
      points: [
        [2, 3],
        [5, 5, 2],
      ],
      output: 'palette.png',
    })
    assert.ok(!main.isError, main.content[0].text)
    assert.equal(main.structuredContent.colors[0].zone, 'greens')
    assert.deepEqual(
      main.structuredContent.samples.map((v) => v.hue),
      [120, 120],
    )
    assert.equal(main.content[1].type, 'image')
    const painted = await call('apply', {
      input: 'green-input.psd',
      ops: [main.structuredContent.example],
      output: 'green-shift.psd',
    })
    assert.ok(!painted.isError, painted.content[0].text)
    const file = await call('tone', {
      input: 'green-shift.psd',
      id: painted.structuredContent.layers[0].id,
      output: 'leaf.ahu',
    })
    assert.ok(!file.isError, file.content[0].text)
    const back = await call('tone', { library: 'leaf.ahu' })
    assert.equal(back.structuredContent.example.settings['greens.saturation'], 15)
    const replay = await call('apply', {
      input: 'green-input.psd',
      ops: [back.structuredContent.apply],
      dryRun: true,
    })
    assert.ok(!replay.isError, replay.content[0].text)
    for (const params of [
      { points: [[21, 30]] },
      { points: [[-1, 3]] },
      { colors: true, low: 2 },
      { points: [[5, 6, 200]] },
    ])
      assert.ok((await call('tone', { input: 'green-input.psd', ...params })).isError)
  }
  {
    const graph = await call('tone', {
      input: 'tiles.psd',
      channel: 'red',
      bins: true,
      ops: [{ op: 'select', kind: 'rectangle', x: 0, y: 0, width: 5, height: 4 }],
      output: 'chart.csv',
    })
    assert.ok(!graph.isError, graph.content[0].text)
    assert.equal(graph.structuredContent.pixels, 20)
    assert.equal(graph.structuredContent.channels.red.bins.length, 256)
    assert.equal(graph.content[1].type, 'image')
    const automatic = await call('apply', {
      input,
      output: 'toned.psd',
      ops: [{ op: 'adjustment', kind: 'curves', auto: { method: 'balance' } }],
    })
    assert.ok(!automatic.isError, automatic.content[0].text)
    const id = automatic.structuredContent.layers[0].id
    const acv = await call('tone', { input: 'toned.psd', id, output: 'light.acv' })
    assert.equal(acv.structuredContent.type, 'acv')
    const loaded = await call('tone', { library: 'light.acv' })
    const reuse = await call('apply', { input, output: 'reuse.psd', ops: [loaded.structuredContent.apply] })
    assert.ok(!reuse.isError, reuse.content[0].text)
    assert.equal(reuse.structuredContent.layers[0].adjustment, 'curves')
    assert.equal((await call('tone', { library: '../outside.acv' })).isError, true)
    assert.equal((await call('tone', { input, high: 10, low: 90 })).isError, true)
    assert.equal(
      (
        await call('apply', {
          input,
          output: 'bad-tone.psd',
          ops: [
            {
              op: 'adjustment',
              kind: 'curves',
              library: 'light.acv',
              points: [
                [0, 255],
                [255, 0],
              ],
            },
          ],
        })
      ).isError,
      true,
    )
  }
  const color = await call('profiles', { profile: 'display-p3', output: 'p3.icc' })
  assert.equal(color.structuredContent.profile.mode, 'RGB')
  const assigned = await call('apply', {
    input,
    output: 'p3.psd',
    ops: [{ op: 'colorProfile', action: 'assign', profileFile: 'p3.icc' }],
  })
  assert.ok(!assigned.isError, assigned.content[0].text)
  const tagged = await call('profiles', { document: 'p3.psd' })
  assert.equal(tagged.structuredContent.profileSha256, color.structuredContent.profileSha256)
  const proofOutput = await call('render', {
    input: 'p3.psd',
    proof: 'srgb',
    gamut: true,
    warningColor: '#d93377',
  })
  assert.ok(
    !proofOutput.isError &&
      proofOutput.structuredContent.gamut &&
      proofOutput.content.some((block) => block.type === 'image'),
  )
  const illegalProfile = await call('profiles', { file: '../elsewhere.icc' })
  assert.ok(illegalProfile.isError)
  const detectedObjects = await call('objects', { input, threshold: 0.45 })
  assert.equal(detectedObjects.structuredContent.engine, 'offline')
  assert.equal(detectedObjects.structuredContent.inputSha256, info.structuredContent.sha256)
  assert.ok(Array.isArray(detectedObjects.structuredContent.objects))
  const isolatedFaces = await call('faces', { input, engine: 'offline' })
  assert.equal(isolatedFaces.structuredContent.engine, 'offline')
  const ball = createCanvas(256, 192)
  const brush = ball.getContext('2d')
  brush.fillStyle = '#aac7df'
  brush.fillRect(0, 0, 256, 192)
  brush.fillStyle = '#d83324'
  brush.beginPath()
  brush.arc(128, 96, 66, 0, 2 * Math.PI)
  brush.fill()
  writeFileSync(join(root, 'subject.png'), ball.toBuffer('image/png'))
  const selectObject = {
    op: 'select',
    kind: 'object',
    engine: 'offline',
    x: 24,
    y: 12,
    width: 208,
    height: 168,
  }
  const isolated = await call('selection', { input: 'subject.png', ops: [selectObject], view: 'cutout' })
  assert.equal(isolated.structuredContent?.selection?.engine, 'offline')
  assert.ok(Math.abs(isolated.structuredContent.selection.area - Math.PI * 66 ** 2) < 900)
  const objectMask = await call('apply', {
    input: 'subject.png',
    output: 'subject-mask.psd',
    ops: [selectObject, { op: 'maskFromSelection', id: '$base' }],
  })
  assert.ok(!objectMask.isError && existsSync(join(root, 'subject-mask.psd')))
  const detected = await call('faces', { input, engine: 'portable' })
  assert.equal(detected.structuredContent.engine, 'portable')
  assert.equal(detected.structuredContent.inputSha256, info.structuredContent.sha256)
  const facePreview = await call('apply', {
    input,
    dryRun: true,
    ops: [
      {
        op: 'pixelFilter',
        id: info.structuredContent.layers[1].id,
        kind: 'liquify',
        liquify: { faces: [{ region: { x: 1, y: 1, width: 22, height: 26 }, adjust: { smile: 17 } }] },
      },
    ],
  })
  assert.ok(!facePreview.isError, facePreview.content[0].text)
  const sliced = await call('apply', {
    input,
    output: 'links.psd',
    ops: [
      { op: 'slice', action: 'fromLayer', id: info.structuredContent.layers[1].id },
      { op: 'slice', action: 'add', x: 40, y: 0, width: 40, height: 30, name: 'Content' },
      { op: 'slice', action: 'update', sliceId: '$2', url: 'https://example.com', altTag: 'Guide' },
    ],
  })
  assert.ok(!sliced.isError, sliced.content[0].text)
  const cuts = await call('inspect', { input: 'links.psd' })
  const s = cuts.structuredContent.slices.items.find((s) => s.name === 'Content')
  assert.equal(s.altTag, 'Guide')
  const cut = await call('render', { input: 'links.psd', slice: s.sliceId })
  assert.ok(cut.content.some((c) => c.type === 'image'))
  const webPackage = await call('export', {
    input: 'links.psd',
    output: 'web.zip',
    group: 'slices',
    html: true,
  })
  assert.equal(webPackage.structuredContent.files.at(-1).name, 'index.html')
  const boards = await call('apply', {
    input,
    output: 'boards.psd',
    ops: [
      {
        op: 'artboard',
        action: 'fromLayers',
        ids: info.structuredContent.layers.map((l) => l.id),
        x: 0,
        y: 0,
        width: 80,
        height: 40,
        name: 'Master',
      },
      { op: 'guide', action: 'layout', boardId: '$1', columns: 2 },
      {
        op: 'artboard',
        action: 'variants',
        id: '$1',
        focus: [0.2, 0.5],
        gap: 4,
        sizes: [
          { width: 40, height: 48 },
          { width: 48, height: 48 },
        ],
      },
    ],
  })
  assert.ok(!boards.isError, boards.content[0].text)
  const aa = (await call('inspect', { input: 'boards.psd' })).structuredContent
  assert.equal(aa.artboards.count, 3)
  assert.equal(aa.guides.length, 9)
  for (const target of [{ boards: true }, { artboard: aa.layers[0].id }]) {
    const image = await call('render', { input: 'boards.psd', ...target })
    assert.ok(
      image.content.some((c) => c.type === 'image'),
      image.content[0].text,
    )
  }
  const exported = await call('export', {
    input: 'boards.psd',
    group: 'artboards',
    format: 'psd',
    output: 'boards.zip',
  })
  assert.ok(!exported.isError, exported.content[0].text)
  assert.equal(exported.structuredContent.files.length, 3)
  const canvas = await call('apply', {
    input,
    output: 'framed.psd',
    ops: [
      { op: 'guide', action: 'add', direction: 'horizontal', location: 12.5, color: '#00bbee' },
      { op: 'imageSize', width: 160, resolution: 240 },
      { op: 'rotateCanvas', angle: 90 },
      { op: 'transform', id: info.structuredContent.layers[0].id, x: 5, y: 4 },
    ],
  })
  assert.ok(!canvas.isError, canvas.content[0].text)
  const framed = (await call('inspect', { input: 'framed.psd' })).structuredContent
  assert.deepEqual([framed.width, framed.height, framed.resolution], [80, 160, 240])
  assert.equal(framed.guides[0].location, 55)
  assert.equal(framed.guides[0].direction, 'vertical')
  assert.equal(framed.layers[0].text, 'Hello')
  const animated = await call('apply', {
    input,
    output: 'animated.psd',
    ops: [
      { op: 'frame', action: 'create' },
      { op: 'frame', action: 'duplicate', delay: 0.6 },
      { op: 'set', id: info.structuredContent.layers[0].id, opacity: 0.25 },
      { op: 'frame', action: 'tween', index: 0, count: 3 },
    ],
  })
  assert.equal(animated.structuredContent.animation.frames.length, 5)
  const motion = await call('animate', {
    input: 'animated.psd',
    output: 'export.gif',
    repeats: 2,
    colors: 64,
  })
  assert.equal(motion.structuredContent.frames, 5)
  const imported = await call('inspect', { input: 'export.gif' })
  assert.equal(imported.structuredContent.animation.repeats, 2)
  const framePreview = await call('render', { input: 'animated.psd', frame: 3 })
  assert.ok(framePreview.content.some((v) => v.type === 'image'))
  const video = await call('apply', {
    input,
    output: 'video.psd',
    ops: [
      { op: 'timeline', action: 'create', duration: 1, fps: 24 },
      { op: 'timeline', action: 'key', kind: 'opacity', id: info.structuredContent.layers[0].id, value: 1 },
      {
        op: 'timeline',
        action: 'key',
        kind: 'opacity',
        id: info.structuredContent.layers[0].id,
        value: 0.4,
        time: 1,
      },
      { op: 'timeline', action: 'seek', time: 0.5 },
    ],
  })
  assert.equal(video.structuredContent.timeline.fps, 24)
  assert.equal(video.structuredContent.layers[0].timeline.tracks[0].keys[1].value, 0.4)
  const thumb = await call('render', { input: 'video.psd', time: 0.2 })
  assert.ok(thumb.content.some((v) => v.type === 'image'))
  const sample = await call('animate', {
    input: 'video.psd',
    from: 0,
    to: 0.5,
    fps: 20,
    output: 'sequence.apng',
  })
  assert.equal(sample.structuredContent.frames, 10)
  const invalid = await call('animate', {
    input: 'video.psd',
    audio: '../blocked.wav',
    output: 'private.mp4',
  })
  assert.equal(invalid.isError, true)
  assert.ok(!existsSync(at('private.mp4')))
  const versions = await call('apply', {
    input,
    output: 'variants.psd',
    ops: [
      { op: 'comp', action: 'add', name: 'Full' },
      { op: 'set', id: info.structuredContent.layers[0].id, visible: false },
      { op: 'comp', action: 'add', name: 'No type' },
    ],
  })
  assert.equal(versions.structuredContent.layerComps.list.length, 2)
  const sheet = await call('render', { input: 'variants.psd', sheet: true })
  assert.ok(sheet.content.some((c) => c.type === 'image'))
  const archive = await call('export', {
    input: 'variants.psd',
    group: 'comps',
    format: 'png',
    output: 'variants.zip',
  })
  assert.equal(archive.structuredContent.files[0].name, '001-Full.png')
  const design = await call('apply', {
    input,
    output: 'linked.psd',
    ops: [
      {
        op: 'layerOptions',
        ids: [info.structuredContent.layers[0].id, info.structuredContent.layers[1].id],
        label: 'violet',
        link: 'link',
      },
      {
        op: 'blending',
        id: info.structuredContent.layers[0].id,
        blendIf: [{ channel: 'gray', source: [0, 24, 215, 255] }],
        excludeChannels: [2],
        knockout: 'shallow',
      },
      { op: 'layerOptions', id: '$2', protect: { position: true } },
      { op: 'mergeLayers', mode: 'stamp', name: '合成速览' },
    ],
  })
  assert.ok(!design.isError, design.content[0].text)
  const stamped = (await call('inspect', { input: 'linked.psd' })).structuredContent.layers
  assert.equal(stamped[0].name, '合成速览')
  assert.equal(stamped[1].label, 'violet')
  assert.equal(stamped[2].link.group, stamped[1].link.group)
  assert.equal(stamped[1].protect.position, true)
  assert.equal(stamped[1].knockout, 'shallow')
  assert.deepEqual(stamped[1].blendIf[0].source, [0, 24, 215, 255])
  const retouch = await call('apply', {
    input,
    output: 'retouch.psd',
    ops: [
      { op: 'layer', name: 'retouch' },
      {
        op: 'retouch',
        kind: 'clone',
        id: '$1',
        sample: 'below',
        source: [12, 6],
        points: [
          [44, 18],
          [50, 26],
        ],
        size: 12,
      },
      {
        op: 'retouch',
        kind: 'dodge',
        id: '$1',
        sample: 'below',
        strength: 0.42,
        points: [[44, 18]],
        size: 7,
        brushPreset: 1,
      },
    ],
  })
  assert.ok(!retouch.isError, retouch.content[0].text)
  const ramp = await call('gradients', { index: 2 })
  assert.ok(ramp.content.some((v) => v.type === 'image'))
  assert.equal(ramp.structuredContent.example.op, 'gradientLayer')
  const brushes = await call('brushes', { index: 3 })
  assert.ok(brushes.content.some((v) => v.type === 'image'))
  assert.equal(brushes.structuredContent.settings.shape, 'pencil')
  const drawn = await call('new', {
    output: 'brushed.psd',
    width: 224,
    height: 100,
    ops: [brushes.structuredContent.example],
  })
  assert.ok(!drawn.isError, drawn.content[0].text)
  const catalog = await call('filters', {})
  assert.ok(catalog.structuredContent.filters.some((f) => f.kind === 'gaussian blur'))
  const spec = await call('filters', { kind: 'gaussian blur' })
  assert.equal(spec.structuredContent.params.radius.unit, 'px')
  const selected = info.structuredContent.layers[0].id
  const smart = await call('apply', {
    input,
    output: 'smart.psd',
    ops: [
      { op: 'convertSmart', id: selected },
      { op: 'editContents', id: '$1', ops: [{ op: 'replaceText', find: 'Hello', replacement: '底稿' }] },
      { op: 'smartFilter', id: '$1', kind: 'gaussian blur', params: { radius: 1.6 } },
      { op: 'filterMask', id: '$1', action: 'selection', selection: { x: 0, y: 0, width: 35, height: 40 } },
    ],
  })
  assert.ok(!smart.isError, smart.content[0].text)
  const converted = smart.structuredContent.layers[0]
  assert.equal(converted.smart.hasFilterMask, true)
  assert.equal(converted.smart.filters[0].params.radius, 1.6)
  const extracted = await call('extract', { input: 'smart.psd', id: converted.id, output: 'inner.psd' })
  assert.ok(!extracted.isError, extracted.content[0].text)
  const inside = await call('inspect', { input: 'inner.psd' })
  assert.equal(inside.structuredContent.layers[0].text, '底稿')
  const convert = { op: 'convertSmart', id: selected, bounds: 'layers' }
  const packed = await call('apply', { input, output: 'bounds.psd', ops: [convert] })
  assert.ok(!packed.isError, packed.content[0].text)
  const object = packed.structuredContent.layers[0]
  const extract = await call('extract', { input: 'bounds.psd', id: object.id, output: 'title.psb' })
  assert.ok(!extract.isError, extract.content[0].text)
  const split = await call('apply', {
    input: 'bounds.psd',
    output: 'split.psd',
    ops: [
      { op: 'smartToLayers', id: object.id, keepOriginal: false },
      { op: 'editText', id: '$1', text: 'Headline' },
    ],
  })
  assert.ok(!split.isError, split.content[0].text)
  assert.equal(split.structuredContent.layers[0].text, 'Headline')
  const badBounds = await call('apply', { input, dryRun: true, ops: [{ ...convert, bounds: 'auto' }] })
  assert.ok(badBounds.isError)
  const preview = await call('render', { input, maxSize: 40 })
  assert.equal(preview.content[1].mimeType, 'image/png')
  const image = await loadImage(Buffer.from(preview.content[1].data, 'base64'))
  assert.deepEqual([image.width, image.height], [40, 20])
  const selectedPx = await call('selection', {
    input,
    ops: [
      { op: 'select', kind: 'ellipse', x: 4, y: 3, width: 32, height: 32 },
      { op: 'select', kind: 'feather', radius: 1.4 },
    ],
    view: 'mask',
  })
  assert.ok(!selectedPx.isError, selectedPx.content[0].text)
  assert.ok(selectedPx.structuredContent.selection.partial > 128)
  assert.equal(selectedPx.content[1].mimeType, 'image/png')
  const proof = await call('compare', { input })
  assert.equal(proof.structuredContent.metrics.max, 0)
  assert.equal(proof.content[1].mimeType, 'image/png')
  const copy = await call('apply', { input, output: 'copy.psd', ops: [] })
  assert.equal(copy.structuredContent.sha256, info.structuredContent.sha256)
  const draft = await call('apply', {
    input,
    dryRun: true,
    ops: [{ op: 'set', id: info.structuredContent.layers[0].id, visible: false }],
  })
  assert.equal(draft.structuredContent.dryRun, true)
  assert.equal(draft.structuredContent.layers[0].visible, false)
  assert.equal(draft.content[1].mimeType, 'image/png')
  async function refused(tool, args, code = 'OUTSIDE_ROOT') {
    const result = await call(tool, args)
    assert.equal(result.isError, true)
    assert.equal(result.structuredContent.error.code, code, result.content[0].text)
  }
  await refused('apply', { input, output: input, ops: [] }, 'OUTPUT_EXISTS')
  await refused('inspect', { input: '../outside.png' })
  await refused('compare', { input, against: '../outside.png' })
  await refused('apply', { input, output: 'invalid.psd', ops: [{ op: 'image', path: at('outside.png') }] })
  await refused('render', { input, output: '../bad.png' })
  await refused('extract', { input: 'smart.psd', id: converted.id, output: '../bad.psd' })
  await refused('apply', {
    input: 'smart.psd',
    output: 'invalid.psd',
    ops: [{ op: 'editContents', id: converted.id, ops: [{ op: 'placeSmart', path: '../outside.png' }] }],
  })
  assert.ok(!existsSync(at('bad.psd')))
  if (process.platform !== 'win32') {
    await refused('inspect', { input: 'link.png' })
    await refused('render', { input, output: 'external/bad.png' })
  }
  assert.ok(!existsSync(at('bad.png')))
  assert.ok(!existsSync(join(root, 'invalid.psd')))
})

test('CLI supports process and spot channels in PSB, rejects mismatched formats', (t) => {
  const { run, at } = fixture(t)
  const args = [
    'new',
    '--width',
    '11',
    '--height',
    '7',
    '--format',
    'PSB',
    '--mode',
    'CMYK',
    '--depth',
    '16',
    '--resolution',
    '300',
    '-o',
  ]
  run([...args, 'wrong.psd'], { error: 'INVALID_ARGUMENT' })
  const doc = run([
    ...args,
    'inks.psb',
    '--ops',
    JSON.stringify([
      { op: 'channel', action: 'add', name: '版 1', kind: 'spot', color: '#2244aa', value: 88 },
    ]),
  ])
  assert.equal(doc.format, 'PSB')
  assert.equal(doc.mode, 'CMYK')
  assert.equal(doc.resolution, 300)
  assert.equal(doc.depth, 16)
  assert.equal(doc.channels[0].name, '版 1')
  assert.equal(readFileSync(at('inks.psb')).readUInt16BE(4), 2)
  run(['apply', 'inks.psb', '--ops', '[{"op":"channel","action":"invert","index":0}]', '-o', 'edit.psb'])
  assert.equal(run(['inspect', 'edit.psb']).channels[0].color, '#2244aa')
  assert.equal(existsSync(at('wrong.psd')), false)
})

test('CLI and the shared operation schema apply simultaneous font mappings by text layer id', (t) => {
  const { run } = fixture(t)
  const ops = [
    { op: 'text', font: 'ArialMT', size: 24, text: 'Side A' },
    { op: 'text', font: 'Georgia', size: 24, text: 'Side B' },
    { op: 'text', font: 'ArialMT', size: 24, text: 'Index' },
    { op: 'mapFonts', ids: ['$1', '$2'], mapping: [
      { from: 'ArialMT', to: 'Georgia' }, { from: 'Georgia', to: 'ArialMT' },
    ] },
  ]
  run(['new', '--width', '330', '--height', '200', '--ops', JSON.stringify(ops), '-o', 'faces.psb'])
  const { layers } = run(['inspect', 'faces.psb'])
  const fonts = layers.filter(l=>l.type==='text').map(l=>[l.text,l.typography.font])
  assert.deepEqual(fonts, [['Index','ArialMT'], ['Side B','ArialMT'], ['Side A','Georgia']])
  assert.equal(run(['schema','--op','mapFonts']).properties.mapping.maxItems, 512)
})

test('CLI writes and reopens styled paragraph and path text with literal replacement and scoped fonts', (t) => {
  const { run } = fixture(t)
  const ops = [
    {
      op: 'text',
      font: 'ArialMT',
      size: 22,
      text: 'May · May',
      spans: [{ start: 6, end: 9, bold: true, color: '#ffe070' }],
      path: { points: [0, 0, 90, -20, 160, -20, 280, 0] },
    },
    {
      op: 'text',
      font: 'ArialMT',
      size: 18,
      text: 'May\nNews',
      shape: 'box',
      boxWidth: 180,
      boxHeight: 120,
      spans: [{ start: 4, end: 8, align: 'right', color: '#00e0ff' }],
    },
    { op: 'replaceText', find: 'May', replacement: '六月', ids: ['$1'] },
    { op: 'replaceFont', find: 'ArialMT', replacement: 'Georgia' },
  ]
  run(['new', '--width', '330', '--height', '200', '--ops', JSON.stringify(ops), '-o', 'sample.psd'])
  const result = run(['inspect', 'sample.psd'])
  const [paragraph, curve] = result.layers
  assert.equal(paragraph.text, 'May\nNews')
  assert.equal(paragraph.typography.font, 'Georgia')
  assert.equal(paragraph.typography.paragraphs[1].style.justification, 'right')
  assert.equal(curve.text, '六月 · 六月')
  assert.deepEqual(curve.typography.path, ops[0].path.points)
  assert.equal(curve.typography.runs.at(-1).style.fauxBold, true)
  assert.equal(curve.textEditable, true)
  const out = run([
    'apply',
    'sample.psd',
    '--ops',
    JSON.stringify([{ op: 'editText', id: curve.id, tracking: 19, warp: 'wave', bend: 15 }]),
    '--dry-run',
  ])
  assert.equal(out.layers[1].typography.tracking, 19)
  assert.equal(out.layers[1].typography.warp, 'wave')
})

test('CLI exposes saved paths, work path and editable native vector geometry to automation', (t) => {
  const { run } = fixture(t)
  const ops = [
    {
      op: 'shape',
      kind: 'rectangle',
      x: 8,
      y: 10,
      width: 80,
      height: 44,
      radius: [5, 9, 3, 2],
      color: '#4c5b60',
      strokeWidth: 3,
    },
    {
      op: 'editShape',
      id: '$1',
      append: true,
      kind: 'ellipse',
      x: 15,
      y: 20,
      width: 30,
      height: 30,
      operation: 'subtract',
    },
    { op: 'path', action: 'save', name: '边界', id: '$1' },
    {
      op: 'path',
      action: 'work',
      paths: [
        {
          open: true,
          knots: [
            [0, 10],
            [20, 20, 40, 20, 60, 20],
            [89, 10],
          ],
        },
      ],
    },
    { op: 'path', action: 'clip', index: 0, flatness: 1.5 },
    { op: 'vectorMask', id: '$base', sourcePath: 0, density: 0.65 },
  ]
  run(['new', '--width', '100', '--height', '80', '--ops', JSON.stringify(ops), '-o', 'shapes.psd'])
  const info = run(['inspect', 'shapes.psd'])
  assert.equal(info.savedPaths[0].name, '边界')
  assert.equal(info.clippingPath.flatness, 1.5)
  assert.equal(info.layers[1].hasVectorMask, true)
  assert.equal(info.layers[1].hasMask, false)
  assert.equal(info.workPath[0].open, true)
  assert.equal(info.layers[0].vector.paths[1].operation, 'subtract')
  assert.equal(info.layers[0].vector.strokeWidth, 3)
})

test('CLI edits embedded PSBs across shared placements and keeps external links explicit', (t) => {
  const { run, at } = fixture(t)
  run([
    'new',
    '--width',
    '90',
    '--height',
    '70',
    '--format',
    'PSB',
    '--ops',
    JSON.stringify([{ op: 'text', text: 'Original', x: 4, y: 32, size: 14, color: '#334466' }]),
    '-o',
    'test.psb',
  ])
  const src = readFileSync(at('test.psb'))
  const report = run([
    'new',
    '--width',
    '360',
    '--height',
    '240',
    '--ops',
    JSON.stringify([
      { op: 'placeSmart', path: 'test.psb', x: 15, y: 20 },
      { op: 'duplicate', id: '$1' },
      { op: 'smartTransform', id: '$2', quad: [150, 20, 270, 20, 290, 120, 132, 117] },
      { op: 'editContents', id: '$1', ops: [{ op: 'replaceText', find: 'Original', replacement: 'New' }] },
    ]),
    '-o',
    'canvas.psd',
  ])
  const [a, b] = report.layers
  assert.equal(a.smart.instances, 2)
  assert.equal(a.smart.id, b.smart.id)
  run(['extract', 'canvas.psd', '--id', String(a.id), '-o', 'nested.psb'])
  assert.equal(run(['inspect', 'nested.psb']).layers[0].text, 'New')
  const changed = run([
    'apply',
    'canvas.psd',
    '--ops',
    JSON.stringify([
      { op: 'smartTransform', id: b.id, rotation: 18, warp: { style: 'flag', bend: 25 } },
      { op: 'replaceSmart', id: a.id, path: 'test.psb', linked: true, scope: 'instance' },
    ]),
    '-o',
    'last.psd',
  ])
  assert.equal(changed.layers[0].smart.linked, true)
  assert.equal(changed.layers[1].smart.warp, 'flag')
  assert.notEqual(changed.layers[0].smart.id, changed.layers[1].smart.id)
  run(['extract', 'last.psd', '--id', String(a.id), '-o', 'bad.psb'], { error: 'DOCUMENT_ERROR' })
  assert.ok(!existsSync(at('bad.psb')))
  assert.deepEqual(readFileSync(at('test.psb')), src)
})

test('CLI previews selections, persists masks as channels and refuses empty paint targets', async (t) => {
  const { run, at } = fixture(t)
  run(['new', '--width', '64', '--height', '42', '--background', '#112233', '-o', 'src.psd'])
  const ops = [
    { op: 'select', kind: 'ellipse', x: 4, y: 3, width: 40, height: 30 },
    { op: 'select', kind: 'feather', radius: 2 },
  ]
  const info = run(['selection', 'src.psd', '--ops', JSON.stringify(ops), '--view', 'mask', '-o', 'mask.png'])
  assert.ok(info.selection.partial > 200)
  const image = await loadImage(readFileSync(at('mask.png')))
  const ctx = createCanvas(64, 42).getContext('2d')
  ctx.drawImage(image, 0, 0)
  assert.equal(ctx.getImageData(24, 18, 1, 1).data[0], 255)
  assert.equal(ctx.getImageData(60, 5, 1, 1).data[0], 0)
  const changed = run([
    'apply',
    'src.psd',
    '--ops',
    JSON.stringify([
      ...ops,
      { op: 'fill', id: '$base', color: '#ffffff' },
      { op: 'saveSelection', name: 'alpha' },
      { op: 'maskFromSelection', id: '$base' },
    ]),
    '-o',
    'masked.psd',
  ])
  assert.equal(changed.channels[0].name, 'alpha')
  assert.equal(changed.layers[0].hasMask, true)
  run(
    [
      'apply',
      'src.psd',
      '--ops',
      JSON.stringify([
        { op: 'select', kind: 'colorRange', colors: ['#ff0000'], fuzziness: 0 },
        { op: 'clear', id: '$base' },
      ]),
      '-o',
      'unsafe.psd',
    ],
    { error: 'EDIT_FAILED' },
  )
  assert.ok(!existsSync(at('unsafe.psd')))
})
test('CLI preserves the layer tree through a crop, selection transform, guide layout and reveal', (t) => {
  const { run } = fixture(t)
  const ops = [
    { op: 'rect', x: 3, y: 5, width: 15, height: 12, color: '#0055ff' },
    { op: 'text', text: 'Card', size: 12, x: 10, y: 25 },
    { op: 'transform', ids: ['$1', '$2'], matrix: [1, 0, 0, 1, 3, 1] },
    { op: 'select', kind: 'rectangle', x: 2, y: 2, width: 52, height: 26 },
    { op: 'crop' },
    { op: 'guide', action: 'layout', columns: 2, gutter: 4 },
  ]
  run([
    'new',
    '--width',
    '60',
    '--height',
    '32',
    '--background',
    '#ffffff',
    '--ops',
    JSON.stringify(ops),
    '-o',
    'work.psd',
  ])
  const first = run(['inspect', 'work.psd'])
  assert.deepEqual([first.width, first.height], [52, 26])
  assert.equal(first.layers.length, 3)
  assert.equal(first.layers[0].text, 'Card')
  assert.deepEqual(
    first.guides.map((g) => g.location),
    [0, 24, 28, 52],
  )
  const reveal = run(['apply', 'work.psd', '--ops', '[{"op":"revealAll"}]', '--dry-run'])
  assert.deepEqual([reveal.width, reveal.height], [60, 32])
})
test('CLI resolves cross-group destinations, distributes layers, round-trips links, and guards invalid ramps', (t) => {
  const { run } = fixture(t)
  const ops = [
    ...[1, 20, 42].map((x) => ({ op: 'rect', x, y: 3, width: 8, height: 6, color: '#a7bbcc' })),
    { op: 'group', ids: ['$1', '$3'], name: 'Markers' },
    { op: 'reorder', ids: ['$2'], where: 'insideTop', relativeTo: '$4' },
    { op: 'distribute', ids: ['$1', '$2', '$3'], edge: 'gapX', relative: 'canvas' },
    { op: 'align', ids: ['$1', '$2', '$3'], edge: 'centerY', relative: 'canvas' },
    { op: 'layerOptions', ids: ['$1', '$3'], label: 'red', link: 'link' },
    { op: 'layerOptions', id: '$1', link: 'disable' },
    { op: 'blending', id: '$2', blendIf: [{ channel: 1, underlying: [10, 39, 191, 240] }], knockout: 'deep' },
  ]
  run(['new', '--width', '64', '--height', '32', '--ops', JSON.stringify(ops), '-o', 'linked.psd'])
  const [group] = run(['inspect', 'linked.psd']).layers
  assert.equal(group.name, 'Markers')
  const [center, last, first] = group.children
  assert.equal(center.knockout, 'deep')
  assert.equal(first.link.enabled, false)
  assert.equal(last.link.enabled, true)
  assert.deepEqual([first.x, center.x, last.x], [0, 28, 56])
  assert.equal(center.y, 13)
  run(
    [
      'apply',
      'linked.psd',
      '--ops',
      '[{"op":"blending","id":1,"blendIf":[{"channel":0,"source":[1,2,3]}]}]',
      '-o',
      'fail.psd',
    ],
    { error: 'INVALID_ARGUMENT' },
  )
})

test('CLI creates an editable PSB artboard, renders isolated board and exports siblings', async (t) => {
  const { run, at } = fixture(t)
  const doc = run([
    'new',
    '--width',
    '100',
    '--height',
    '90',
    '--format',
    'PSB',
    '-o',
    'set.psb',
    '--ops',
    JSON.stringify([
      {
        op: 'artboard',
        action: 'fromLayers',
        ids: ['$base'],
        width: 100,
        height: 90,
        x: 0,
        y: 0,
        name: '底稿',
      },
      { op: 'text', text: 'Keep', x: 10, y: 40, size: 15, above: '$1' },
      { op: 'rect', x: 2, y: 2, width: 4, height: 4, color: '#ff3355', above: '$1' },
      {
        op: 'artboard',
        action: 'duplicate',
        id: '$1',
        name: '竖版',
        width: 40,
        height: 92,
        gap: 12,
        contentFit: 'adaptive',
      },
    ]),
  ])
  assert.equal(doc.artboards.count, 2)
  const info = run(['inspect', 'set.psb'])
  assert.equal(info.layers[0].children.find((l) => l.text).text, 'Keep')
  assert.equal(info.layers[0].artboard.width, 40)
  assert.equal(info.layers[0].artboard.x, 112)
  run(['render', 'set.psb', '--artboard', String(info.layers[0].id), '-o', 'solo.png'])
  const image = await loadImage(at('solo.png'))
  assert.deepEqual([image.width, image.height], [40, 92])
  run(['render', 'set.psb', '--boards', '-o', 'sheet.jpg'])
  assert.equal(
    run(['export', 'set.psb', '--group', 'artboards', '--format', 'psb', '-o', 'all.zip']).files.length,
    2,
  )
})

test('CLI keeps slice and layer references, independently exports selected slices and a static page', async (t) => {
  const { run, at } = fixture(t)
  const doc = run([
    'new',
    '--width',
    '101',
    '--height',
    '47',
    '-o',
    'web.psd',
    '--ops',
    JSON.stringify([
      { op: 'guide', action: 'add', direction: 'vertical', location: 33.5 },
      { op: 'slice', action: 'fromGuides', baseName: 'Hero' },
      { op: 'slice', action: 'update', sliceId: '$2', url: 'https://example.com/', message: 'Open' },
      { op: 'rect', x: 42, y: 16, width: 50, height: 29, color: '#fdc452' },
      { op: 'slice', action: 'fromLayer', id: '$4', name: 'Badge' },
      { op: 'move', id: '$4', x: 44, y: 13 },
    ]),
  ])
  const info = run(['inspect', 'web.psd'])
  const list = info.slices.items
  assert.equal(doc.slices.items[0].width, 34)
  assert.equal(list[0].message, 'Open')
  assert.equal(list[2].x, 44)
  run(['render', 'web.psd', '--slice', String(list[2].sliceId), '-o', 'one.png'])
  const img = await loadImage(at('one.png'))
  assert.deepEqual([img.width, img.height], [50, 29])
  run(['render', 'web.psd', '--slices', '-o', 'map.png'])
  const zip = run([
    'export',
    'web.psd',
    '--group',
    'slices',
    '--slice-ids',
    [list[0].sliceId, list[2].sliceId].join(','),
    '-o',
    'two.zip',
  ])
  assert.equal(zip.files.length, 2)
  const page = run(['export', 'web.psd', '--group', 'slices', '--html', '-o', 'page.zip'])
  assert.equal(page.files.at(-1).name, 'index.html')
})

test('Brush library utilities inspect and convert local ABR and JSON libraries and replay the same pencil', async (t) => {
  const { at, run } = fixture(t)
  const info = run(['brushes', '-o', 'brushes.json'])
  assert.equal(info.brushes[3].shape, 'pencil')
  run(['brushes', '--library', 'brushes.json', '--index', '3', '-o', 'pencil.abr'])
  const tip = run(['brushes', '--library', 'pencil.abr', '--index', '0', '-o', 'example.png'])
  assert.equal(tip.name, '铅笔')
  assert.equal(tip.settings.shape, 'sampled')
  const png = await loadImage(at('example.png'))
  assert.deepEqual([png.width, png.height], [560, 160])
  for (const [name, params] of Object.entries({
    stock: { brushPreset: 3 },
    custom: { brushLibrary: 'brushes.json', brushPreset: 3 },
    abr: { brushLibrary: 'pencil.abr', brushPreset: 0 },
  })) {
    const stroke = {
      op: 'stroke',
      id: '$base',
      color: '#8b4714',
      size: 14,
      points: [
        [15, 22, 0.5],
        [64, 87, 1],
        [112, 42, 0.25],
      ],
      brush: { pressureSize: true, flow: 0.72 },
      ...params,
    }
    run(['new', '--width', '128', '--height', '128', '-o', name + '.psd', '--ops', JSON.stringify([stroke])])
    run(['render', name + '.psd', '-o', name + '.png'])
  }
  assert.deepEqual(readFileSync(at('stock.png')), readFileSync(at('custom.png')))
  run(['brushes', '--index', '25'], { error: 'INVALID_ARGUMENT' })
  run(['brushes', '-o', 'brushes.json'], { error: 'OUTPUT_EXISTS' })
})

test('CLI retouch samples explicit layer aliases, covers visible below, relights then repairs a spot', async (t) => {
  const { run, at } = fixture(t)
  const ops = [
    { op: 'rect', name: 'source', x: 6, y: 6, width: 20, height: 20, color: '#cc4a29' },
    { op: 'layer', name: 'retouch' },
    {
      op: 'retouch',
      kind: 'clone',
      id: '$2',
      sourceId: '$1',
      source: [16, 16],
      points: [[68, 18]],
      size: 18,
    },
    {
      op: 'retouch',
      kind: 'dodge',
      id: '$2',
      sample: 'below',
      range: 'all',
      strength: 0.6,
      points: [
        [10, 58],
        [32, 58],
      ],
      size: 14,
    },
    { op: 'retouch', kind: 'spotHeal', id: '$2', sample: 'all', points: [[16, 16]], size: 36 },
  ]
  run([
    'new',
    '--width',
    '96',
    '--height',
    '76',
    '--background',
    '#888888',
    '--ops',
    JSON.stringify(ops),
    '-o',
    'clean.psd',
  ])
  run(['render', 'clean.psd', '-o', 'clean.png'])
  const png = await loadImage(at('clean.png')),
    ctx = createCanvas(96, 76).getContext('2d')
  ctx.drawImage(png, 0, 0)
  const atPixel = (x, y) => [...ctx.getImageData(x, y, 1, 1).data]
  assert.deepEqual(atPixel(68, 18), [204, 74, 41, 255])
  assert.ok(atPixel(21, 58)[0] > 136)
  assert.deepEqual(atPixel(16, 16), [136, 136, 136, 255])
})

test('CLI fills from a stored channel, patches by an alias, and saves a movable selection to PSB', async (t) => {
  const { run, at } = fixture(t)
  const region = { x: 6, y: 6, width: 20, height: 20 }
  const ops = [
    { op: 'fill', id: '$base', selection: region, color: '#ff2211' },
    { op: 'rect', ...region, x: 52, color: '#105acc' },
    { op: 'select', kind: 'rectangle', ...region, x: 52 },
    { op: 'saveSelection', name: 'Source' },
    { op: 'select', kind: 'rectangle', ...region },
    {
      op: 'repair',
      id: '$base',
      action: 'fill',
      sourceChannel: 0,
      colorAdapt: 0,
      rotation: 'medium',
      method: 'texture',
      scale: true,
      mirror: true,
    },
    {
      op: 'repair',
      id: '$6',
      action: 'move',
      offset: [0, 36],
      method: 'smooth',
      colorAdapt: 0,
      output: 'new',
    },
    { op: 'repair', id: '$7', action: 'patch', sourceId: '$2', offset: [46, -36], colorAdapt: 0 },
  ]
  run([
    'new',
    '--width',
    '96',
    '--height',
    '76',
    '--background',
    '#888888',
    '--ops',
    JSON.stringify(ops),
    '-o',
    'move.psb',
  ])
  run(['render', 'move.psb', '-o', 'move.png'])
  const png = await loadImage(at('move.png')),
    ctx = createCanvas(96, 76).getContext('2d')
  ctx.drawImage(png, 0, 0)
  const pixel = (x, y) => [...ctx.getImageData(x, y, 1, 1).data]
  assert.deepEqual(pixel(15, 15), [136, 136, 136, 255])
  assert.deepEqual(pixel(15, 52), [16, 90, 204, 255])
  assert.deepEqual(pixel(60, 15), [16, 90, 204, 255])
})

test('GRD/GGR presets, live fills, bucket sampling, masks and opacity are scriptable without flattening', async (t) => {
  const { run, at } = fixture(t)
  const result = run(['gradients', '-o', 'library.grd'])
  assert.ok(result.count >= 10)
  const sample = run(['gradients', '--index', '1', '--library', 'library.grd', '-o', 'swatch.png'])
  assert.equal(sample.settings.opacityStops.at(-1).opacity, 0)
  const image = await loadImage(at('swatch.png'))
  const ctx = createCanvas(560, 96).getContext('2d')
  ctx.drawImage(image, 0, 0)
  assert.ok(ctx.getImageData(4, 4, 1, 1).data[3] > 245)
  assert.ok(ctx.getImageData(555, 90, 1, 1).data[3] < 10)
  run(['gradients', '--index', '2', '--library', 'library.grd', '-o', 'ramp.ggr'])
  run(['gradients', '--library', 'ramp.ggr', '-o', 'ramp.json'])
  const ops = [
    { op: 'bucket', id: '$base', x: 1, y: 2, color: '#89d0ca' },
    { op: 'select', kind: 'ellipse', x: 14, y: 10, width: 60, height: 36 },
    {
      op: 'gradientLayer',
      name: 'Gradient',
      gradientLibrary: 'library.grd',
      gradientPreset: 4,
      line: [10, 14, 39, 23],
      gradient: { style: 'radial' },
    },
    { op: 'select', kind: 'none' },
    {
      op: 'gradient',
      id: '$3',
      line: [0, 0, 50, 1],
      target: 'mask',
      gradientLibrary: 'ramp.json',
      gradientPreset: 0,
    },
    { op: 'strokeSelection', id: '$base', position: 'inside', width: 3, color: '#135670' },
  ]
  run(['new', '--width', '90', '--height', '70', '--ops', JSON.stringify(ops), '-o', 'paint.psd'])
  const info = run(['inspect', 'paint.psd'])
  assert.equal(info.layers[0].vector.gradient.style, 'radial')
  assert.equal(info.layers[0].vector.gradient.stops.length, 4)
  const map = run([
    'apply',
    'paint.psd',
    '--ops',
    JSON.stringify([
      {
        op: 'adjustment',
        kind: 'gradient map',
        gradientLibrary: 'library.grd',
        gradientPreset: 6,
        settings: { dither: true },
      },
    ]),
    '-o',
    'mapped.psd',
  ])
  assert.equal(map.layers[0].gradient.stops.length, 3)
  const all = run(['gradients', '--document', 'mapped.psd'])
  assert.deepEqual(all.gradients.map((g) => g.source).sort(), ['fill', 'gradient map'])
  const idx = all.gradients.findIndex((g) => g.source === 'gradient map')
  const selected = run([
    'gradients',
    '--document',
    'mapped.psd',
    '--index',
    String(idx),
    '-o',
    'extracted.grd',
  ])
  const proof = run(['apply', 'paint.psd', '--ops', JSON.stringify([selected.mapExample]), '--dry-run'])
  assert.deepEqual(proof.layers[0].gradient, map.layers[0].gradient)
  const sampled = run(['gradients', '--document', 'mapped.psd', '--sample', '5', '-o', 'sampled.json'])
  assert.ok(sampled.mapExample.gradient.stops.length >= 2)
  run(['gradients', '--sample', '4'], { error: 'INVALID_ARGUMENT' })
  run(['gradients', '--document', 'paint.psd', '--library', 'library.grd'], { error: 'INVALID_ARGUMENT' })
  run(['gradients', '--index', '4095'], { error: 'INVALID_ARGUMENT' })
  run(['gradients', '-o', 'library.grd'], { error: 'OUTPUT_EXISTS' })
})

test('CLI transfers live layers from an explicit workspace photo and keeps clipboard state within each batch', (t) => {
  const { run, at } = fixture(t)
  const file = '来源.psd'
  const args = ['new', '--width', '100', '--height', '60', '--background', '#556699', '--ops']
  const src = run([
    ...args,
    JSON.stringify([{ op: 'text', text: 'RIVER', font: 'ArialMT', size: 15, color: '#c8ddff', x: 5, y: 24 }]),
    '-o',
    file,
  ])
  const report = run(['inspect', file])
  const original = readFileSync(at(file))
  const id = report.layers[0].id
  const copy = { op: 'copy', path: file, id, expect: src.sha256 }
  const paste = { op: 'paste', x: 20, y: 30, name: '英文标题' }
  const target = 'target.psd'
  run([
    ...args,
    JSON.stringify([
      copy,
      paste,
      { op: 'editText', id: '$2', text: 'LAKE' },
      { op: 'copy', merged: true, selection: { x: 0, y: 0, width: 15, height: 13 } },
      { op: 'select', kind: 'ellipse', x: 68, y: 12, width: 12, height: 12 },
      { op: 'paste', mode: 'inside', name: '图案' },
    ]),
    '-o',
    target,
  ])
  const layers = run(['inspect', target]).layers
  assert.equal(layers[1].type, 'text')
  assert.equal(layers[1].text, 'LAKE')
  assert.equal(layers[0].name, '图案')
  assert.ok(layers[0].mask)
  assert.deepEqual(readFileSync(at(file)), original)
  run([...args, JSON.stringify([paste]), '-o', 'missing.psd'], { error: 'EDIT_FAILED' })
  run([...args, JSON.stringify([{ ...copy, expect: '0'.repeat(64) }, paste]), '-o', 'stale.psd'], {
    error: 'STALE_INPUT',
  })
  assert.equal(existsSync(at('stale.psd')), false)
})

test('CLI content scale protects a stored channel and can cut a discarded column while preserving a separate title', (t) => {
  const { run } = fixture(t)
  const ops = [
    { op: 'fill', id: '$base', selection: { x: 28, y: 8, width: 32, height: 21 }, color: '#d3a65b' },
    { op: 'text', x: 3, y: 22, size: 13, font: 'ArialMT', color: '#663331', text: 'Note' },
    { op: 'select', kind: 'rectangle', x: 26, y: 5, width: 36, height: 27 },
    { op: 'saveSelection', name: 'Protect' },
    { op: 'select', kind: 'none' },
    {
      op: 'contentScale',
      id: '$base',
      width: 70,
      anchor: 'topLeft',
      resizeCanvas: true,
      protectChannel: 0,
      strokes: [
        {
          mode: 'remove',
          size: 9,
          points: [
            [13, 0],
            [13, 40],
          ],
        },
      ],
    },
  ]
  run([
    'new',
    '--width',
    '96',
    '--height',
    '40',
    '--background',
    '#224433',
    '-o',
    'scaled.psd',
    '--ops',
    JSON.stringify(ops),
  ])
  const d = run(['inspect', 'scaled.psd'])
  assert.deepEqual([d.width, d.height, d.layers.length], [70, 40, 2])
  assert.equal(d.layers[0].text, 'Note')
  assert.equal(d.layers[1].width, 70)
})

test('Liquify mesh export and replay, non-destructive edits and explicit displacement relinking', (t) => {
  const { run, at } = fixture(t)
  const source = ['new', '--width', '120', '--height', '100', '--background', '#808080']
  run([
    ...source,
    '-o',
    'plate.psd',
    '--ops',
    JSON.stringify([
      { op: 'fill', id: '$base', selection: { x: 5, y: 8, width: 40, height: 78 }, color: '#e8a028' },
    ]),
  ])
  const use = (name, output, ops) => run(['apply', name, '-o', output, '--ops', JSON.stringify(ops)])
  const convert = { op: 'convertSmart', id: '$base' }
  const fx = { op: 'smartFilter', kind: 'liquify', id: '$1' }
  use('plate.psd', 'active.psd', [
    convert,
    {
      ...fx,
      liquify: {
        strokes: [
          { tool: 'freeze', points: [[10, 30]], size: 30 },
          { tool: 'twirl', points: [[43, 52, 0.75]], size: 70 },
          {
            tool: 'forward',
            points: [
              [42, 50],
              [62, 53],
            ],
            size: 30,
          },
        ],
      },
    },
  ])
  const row = (file) => run(['inspect', file]).layers[0]
  const first = row('active.psd')
  assert.equal(first.smart.filters[0].mesh.rows, 25)
  const extract = (name, id, output) =>
    run(['extract', name, '--id', String(id), '--mesh', '0', '-o', output])
  assert.equal(extract('active.psd', first.id, 'warp.msh').format, 'msh')
  use('plate.psd', 'replay.psd', [convert, { ...fx, liquify: { mesh: 'warp.msh' } }])
  extract('replay.psd', row('replay.psd').id, 'replay.msh')
  assert.deepEqual(readFileSync(at('replay.msh')), readFileSync(at('warp.msh')))
  use('replay.psd', 'displaced.psd', [{ op: 'smartFilter', kind: 'displace', id: '$base', map: 'plate.psd' }])
  const a = row('displaced.psd')
  assert.equal(a.smart.filters[0].mapName, 'plate.psd')
  assert.equal(a.smart.filters[0].mapLoaded, false)
  use('displaced.psd', 'updated.psd', [
    {
      op: 'smartFilter',
      action: 'update',
      index: 0,
      id: '$base',
      params: { horizontalScale: -15 },
      map: 'plate.psd',
    },
  ])
  const b = row('updated.psd')
  assert.equal(b.smart.filters[0].params.horizontalScale, -15)
  assert.deepEqual(b.smart.filters[1].mesh, first.smart.filters[0].mesh)
})

test('Local landmarks can be inspected and supplied to an editable Liquify operation', (t) => {
  const { run } = fixture(t)
  run(['new', '--width', '240', '--height', '200', '--background', '#222222', '-o', 'face.psd'])
  const before = run(['faces', 'face.psd', '--engine', 'portable'])
  assert.deepEqual(before.faces, [])
  const ops = [
    { op: 'convertSmart', id: '$base' },
    {
      op: 'smartFilter',
      kind: 'liquify',
      id: '$1',
      liquify: {
        faces: [
          {
            region: { x: 50, y: 8, width: 138, height: 172, mouth: [120, 128] },
            adjust: { leftEyeSize: 22, smile: 18 },
          },
        ],
      },
    },
  ]
  run([
    'apply',
    'face.psd',
    '--ops',
    JSON.stringify(ops),
    '--expect',
    before.inputSha256,
    '-o',
    'face-copy.psd',
  ])
  const r = run(['inspect', 'face-copy.psd'])
  assert.ok(r.layers[0].smart.filters[0].mesh.bytes > 2048)
})

test('CLI profile import, color conversion and proof output have explicit tag policies', (t) => {
  const { run, at } = fixture(t)
  const profiles = run(['profiles']).profiles
  assert.equal(profiles.length, 11)
  const a = run(['profiles', '--profile', 'display-p3', '-o', 'p3.icm'])
  assert.equal(a.profileSha256, run(['profiles', '--file', 'p3.icm']).profileSha256)
  const one = [{ op: 'colorProfile', action: 'assign', profileFile: 'p3.icm' }]
  run([
    'new',
    '--width',
    '48',
    '--height',
    '16',
    '--background',
    '#00ff00',
    '--ops',
    JSON.stringify(one),
    '-o',
    'p.psd',
  ])
  const digest = (name) => run(['profiles', '--document', name]).profileSha256
  assert.equal(digest('p.psd'), a.profileSha256)
  run([
    'render',
    'p.psd',
    '--proof',
    'srgb',
    '--gamut',
    '--warning-color',
    '#cc00dd',
    '--no-black',
    '--intent',
    'relative',
    '-o',
    'proof.png',
  ])
  const srgb = run(['profiles', '--profile', 'srgb'])
  assert.equal(digest('proof.png'), srgb.profileSha256)
  run(['render', 'p.psd', '--color-space', 'document', '-o', 'p.jpg'])
  assert.equal(digest('p.jpg'), a.profileSha256)
  run(['render', 'p.psd', '--color-space', 'untagged', '-o', 'u.webp'])
  assert.equal(digest('u.webp'), undefined)
  run(['render', 'p.psd', '--gamut', '-o', 'bad.png'], { error: 'INVALID_ARGUMENT' })
  assert.equal(existsSync(at('bad.png')), false)
  run([
    'apply',
    'p.psd',
    '--ops',
    JSON.stringify([{ op: 'colorProfile', action: 'convert', profile: 'srgb' }]),
    '-o',
    's.psd',
  ])
  assert.equal(digest('s.psd'), srgb.profileSha256)
  run([
    'apply',
    's.psd',
    '--ops',
    JSON.stringify([{ op: 'colorProfile', action: 'discard' }]),
    '-o',
    'removed.psd',
  ])
  assert.equal(run(['profiles', '--document', 'removed.psd']).state, 'untagged')
})

test('CLI copies native pattern tiles, selects indexed PAT, exports GPAT and rejects conflicting input', async (t) => {
  const { run, at } = fixture(t)
  const start = ['new', '--width', '47', '--height', '35', '--background', '#681234']
  run([
    ...start,
    '--ops',
    JSON.stringify([
      { op: 'pattern', action: 'define', name: 'Surface' },
      { op: 'select', kind: 'rectangle', x: 4, y: 6, width: 9, height: 13 },
      { op: 'pattern', action: 'define', name: '印花' },
    ]),
    '-o',
    'input.psd',
  ])
  const lib = run(['patterns', '--document', 'input.psd', '-o', 'tiles.pat'])
  assert.equal(lib.count, 2)
  const args = ['patterns', '--library', 'tiles.pat']
  const tile = run([...args, '--index', '1', '-o', 'chosen.png'])
  assert.equal(tile.patterns[0].id, lib.patterns[1].id)
  assert.equal(tile.patterns[0].name, '印花')
  const img = await loadImage(readFileSync(at('chosen.png')))
  assert.equal(img.width, 9)
  assert.equal(img.height, 13)
  run([...start, '--ops', JSON.stringify([tile.import, tile.example]), '-o', 'next.psd'])
  const out = run(['patterns', '--document', 'next.psd', '--gimp', '-o', 'single.pat'])
  assert.equal(out.patterns[0].id, lib.patterns[1].id)
  assert.equal(readFileSync(at('single.pat')).subarray(20, 24).toString(), 'GPAT')
  run([...args, '--index', '2'], { error: 'INVALID_ARGUMENT' })
  run([...args, '--document', 'input.psd'], { error: 'INVALID_ARGUMENT' })
  run([...args, '-o', 'tiles.pat'], { error: 'OUTPUT_EXISTS' })
})

test('CLI and MCP use the same editable photo-filter presets, neutral samples and preview', async t => {
  const { dir, at, run } = fixture(t)
  const input = 'cast.psd', kind = 'photo filter'
  run(['new', '--width', '40', '--height', '29', '--background', '#c3b198', '-o', input])
  const ops = [{ op: 'adjustment', kind, auto: { method: 'neutralize', x: 11, y: 7, radius: 2 } }]
  const args = ['apply', input, '--ops', JSON.stringify(ops)]
  const cli = run([...args, '-o', 'cli.psd'])
  const filter = cli.layers.find(l => l.adjustment === kind)
  assert.deepEqual(filter.settings, { color: '#1dadff', density: .47, preserveLuminosity: true })
  const client = new Client({ name: 'photo-filter-test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  const call = (name, data) => client.callTool({ name: 'photosuper_' + name, arguments: data })
  try {
    const guide = await call('operations', { op: 'adjustment', kind })
    assert(!guide.isError, guide.content[0].text)
    assert.match(guide.content[0].text, /warm85/)
    assert.match(guide.content[0].text, /neutralize/)
    const dry = await call('apply', { input, ops, dryRun: true })
    assert.equal(dry.structuredContent.sha256, cli.sha256)
    const preview = decodePng(Buffer.from(dry.content[1].data, 'base64')).data
    assert.deepEqual([...preview.slice(0, 4)], [180, 180, 180, 255])
    const preset = { op: 'editAdjustment', kind, id: filter.id, settings: { preset: 'cool80' } }
    const changed = await call('apply', { input: 'cli.psd', output: 'cool.psb', ops: [preset] })
    assert(!changed.isError, changed.content[0].text)
    const reopened = run(['inspect', 'cool.psb']).layers.find(l => l.adjustment === kind)
    assert.deepEqual(reopened.settings, { ...filter.settings, color: '#006dff' })
    const fail = await call('apply', { input, output: 'invalid.psd',
      ops: [{ ...ops[0], auto: { ...ops[0].auto, hue: -10 } }] })
    assert(fail.isError)
    assert(!existsSync(at('invalid.psd')))
  } finally {
    await client.close()
  }
})

test('Lab color balance keeps dormant native fields when CLI and MCP edit opposing axes', async t => {
  const { dir, at, run } = fixture(t)
  const input = 'lab.psd', kind = 'color balance'
  run(['new', '--width', '25', '--height', '22', '--mode', 'Lab', '--depth', '16', '--background', '#818181', '-o', input])
  const first = { op: 'adjustment', kind, settings: { 'midtones.cyanRed': 25,
    'midtones.magentaGreen': 14, 'midtones.yellowBlue': 9, preserveLuminosity: false } }
  const cli = run(['apply', input, '--ops', JSON.stringify([first]), '-o', 'first.psd'])
  const layer = cli.layers.find(l => l.adjustment === kind)
  const client = new Client({ name: 'balance-test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  const call = (name, data) => client.callTool({ name: 'photosuper_' + name, arguments: data })
  try {
    const guide = await call('operations', { op: 'editAdjustment', kind, mode: 'Lab' })
    assert(!guide.isError, guide.content[0].text)
    assert.match(guide.content[0].text, /a 绿 \/ 红/)
    assert.match(guide.content[0].text, /b 蓝 \/ 黄/)
    const preview = await call('apply', { input, ops: [first], dryRun: true })
    assert.equal(preview.structuredContent.sha256, cli.sha256)
    const patch = { op: 'editAdjustment', id: layer.id, kind, settings: { 'midtones.yellowBlue': -35 } }
    const changed = await call('apply', { input: 'first.psd', output: 'second.psb', ops: [patch] })
    assert(!changed.isError, changed.content[0].text)
    const final = run(['inspect', 'second.psb']).layers.find(l => l.adjustment === kind)
    assert.deepEqual(final.settings, { ...layer.settings, ...patch.settings })
    assert.equal(final.settings['midtones.cyanRed'], 25)
    assert.equal(final.settings.preserveLuminosity, false)
    const fail = await call('apply', { input: 'second.psb', output: 'bad.psd',
      ops: [{ ...patch, settings: { 'midtones.magentaGreen': 0.1 } }] })
    assert(fail.isError && !existsSync(at('bad.psd')))
  } finally {
    await client.close()
  }
})

test('CLI and MCP convert a legacy pattern reference and keep the source PAT available', async t => {
  const { dir, at, run } = fixture(t)
  const input = 'fabric.psd'
  run(['new', '--width', '39', '--height', '31', '--background', '#151821', '-o', input, '--ops', JSON.stringify([
    { op: 'rect', x: 1, y: 2, width: 3, height: 5, color: '#da504b' },
    { op: 'pattern', action: 'define', name: '织布', selection: { x: 0, y: 0, width: 9, height: 12 } },
    { op: 'effect', id: 1, kind: 'patternOverlay', patternId: '@last', scale: .81 },
  ])])
  const source = run(['patterns', '--document', input, '-o', 'original.pat'])
  const op = { op: 'pattern', action: 'smooth', id: 1, target: 'overlay' }
  const args = fields => ['apply', input, '--ops', JSON.stringify([{ ...op, ...fields }])]
  run([...args({}), '-o', 'cli.psd'])
  run([...args({ name: 'conflict' }), '-o', 'invalid.psd'], { error: 'INVALID_ARGUMENT' })
  const client = new Client({ name: 'legacy-pattern-test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  const call = (name, data) => client.callTool({ name: 'photosuper_' + name, arguments: data })
  try {
    const guide = await call('operations', { op: 'pattern' })
    assert.match(guide.content[0].text, /smooth/)
    const dry = await call('apply', { input, ops: [op], dryRun: true })
    assert(!dry.isError, dry.content[0].text)
    const edited = await call('apply', { input, ops: [op], output: 'mcp.psb' })
    assert(!edited.isError, edited.content[0].text)
    for (const file of ['cli.psd', 'mcp.psb']) {
      const render = await call('render', { input: file })
      assert(!render.isError, render.content[0].text)
      assert.deepEqual(decodePng(Buffer.from(dry.content[1].data, 'base64')).data,
        decodePng(Buffer.from(render.content[1].data, 'base64')).data)
      const args = ['patterns', '--document', file]
      const all = run(args)
      assert.equal(all.count, 2)
      const i = all.patterns.findIndex(p => p.id === source.patterns[0].id)
      const tile = all.patterns[1 - i]
      assert.deepEqual([tile.width, tile.height], [9, 6])
      run([...args, '--index', String(i), '-o', file + '.pat'])
      assert.deepEqual(readFileSync(at(file + '.pat')), readFileSync(at('original.pat')))
    }
    const wrong = await call('apply', { input, ops: [{ ...op, index: 1 }], output: 'invalid.psd' })
    assert(wrong.isError && !existsSync(at('invalid.psd')))
  } finally {
    await client.close()
  }
})

test('CLI and MCP apply glow fades without changing the multi-color ramp', async t => {
  const { dir, at, run } = fixture(t)
  const input = 'glow.psd', kind = 'innerGlow'
  const op = { op: 'effect', kind, id: 2, fade: 'out' }
  const gradient = { stops: [{ color: '#ba082e' }, { color: '#00ba08' }, { color: '#082eba' }] }
  run(['new', '--width', '80', '--height', '75', '--background', '#151821', '-o', input, '--ops', JSON.stringify([
    { op: 'rect', x: 5, y: 8, width: 71, height: 61, color: '#da504b' },
    { ...op, gradient, size: 25, method: 'perceptual' },
  ])])
  const effect = file => run(['inspect', file]).layers.find(l => l.id === op.id).effects.find(f => f.kind === kind)
  const first = effect(input)
  assert.deepEqual(first.gradient.opacityStops.map(s => s.opacity), [1, 0])
  run(['apply', input, '--ops', JSON.stringify([{ ...op, fade: 'custom' }]), '-o', 'bad.psd'], { error: 'INVALID_ARGUMENT' })
  const client = new Client({ name: 'glow-test', version: '1.0.0' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  const call = (name, data) => client.callTool({ name: 'photosuper_' + name, arguments: data })
  try {
    const guide = await call('operations', { op: 'effect' })
    assert.match(guide.content[0].text, /fade/)
    const ops = [{ ...op, fade: 'in' }]
    const dry = await call('apply', { input, ops, dryRun: true })
    assert(!dry.isError, dry.content[0].text)
    const output = 'glow.psb'
    const edit = await call('apply', { input, ops, output })
    assert(!edit.isError, edit.content[0].text)
    const result = effect(output)
    assert.deepEqual(result.gradient.opacityStops.map(s => s.opacity), [0, 1])
    assert.deepEqual(result.gradient.stops, first.gradient.stops)
    assert.equal(result.method, 'perceptual')
    const render = await call('render', { input: output })
    assert.deepEqual(decodePng(Buffer.from(dry.content[1].data, 'base64')).data,
      decodePng(Buffer.from(render.content[1].data, 'base64')).data)
    const wrong = await call('apply', { input, ops: [{ ...op, kind: 'stroke' }], output: 'bad.psd' })
    assert(wrong.isError && !existsSync(at('bad.psd')))
  } finally {
    await client.close()
  }
})

test('protected PSD and PSB delivery supports source extraction and subsequent MCP content edits', async t => {
  const { dir, at, run } = fixture(t)
  const input = 'look.psd', kind = 'color balance'
  const steps = [
    { op: 'adjustment', kind, name: 'Look', settings: { 'midtones.cyanRed': 21 } },
    { op: 'rect', name: 'Badge', x: 7, y: 8, width: 12, height: 15, color: '#1ca43a' },
  ]
  const make = ['new', '--width', '31', '--height', '26', '--background', '#804841',
    '--mode', 'Grayscale', '--depth', '16', '--ops', JSON.stringify(steps)]
  const first = run([...make, '-o', input])
  const source = readFileSync(at(input))
  assert.equal(first.compatibility.photoshop[0].kind, kind)
  const flags = ['--protect-adjustments', '--photoshop-16']
  const args = ['apply', input, '--ops', '[]', ...flags]
  const plan = run([...args, '--format', 'PSB', '--dry-run'])
  const done = run([...args, '-o', 'layered.psb'])
  assert.deepEqual(plan.protection, done.protection)
  assert.ok(done.photoshop16)
  assert.equal(done.compatibility.photoshop, undefined)
  assert.equal(done.protection.remainingLayers, 1)
  assert.equal(done.protection.embeddedLayers, 2)
  assert.equal(done.protection.photoshop[0].name, 'Look')
  assert.equal(done.protection.display.max, 0)
  assert.equal(done.layers[0].name, 'Badge')
  const id = done.protection.id, inner = done.protection.photoshop[0].id
  const info = done.layers.find(l => l.id === id)
  assert.equal(info.smart.adjustmentSource.format, 'psd')
  const cliSource = run(['extract', 'layered.psb', '--id', String(id), '--adjustment-source', '-o', 'look-only.psd'])
  assert.equal(info.smart.adjustmentSource.bytes, readFileSync(at('look-only.psd')).length)
  assert.equal(cliSource.adjustmentSource, true)
  assert.equal(run(['inspect','look-only.psd']).layers.find(l => l.id === inner).settings['midtones.cyanRed'], 21)
  const all = run(['extract', 'layered.psb', '--id', String(id), '-o', 'object.psd'])
  assert.notEqual(all.sha256, cliSource.sha256)
  const wrapper = run(['inspect','object.psd'])
  assert.ok(wrapper.layers.some(l => l.type === 'smart' && !l.visible))
  run([...args,'--appearance','-o','wrong.psd'], { error:'INVALID_ARGUMENT' })
  run([...args,'-o','wrong.pdf'], {error:'INVALID_ARGUMENT'})
  run([...args,'-o','wrong.tiff'], {error:'INVALID_ARGUMENT'})
  const invalid = ['extract', 'layered.psb', '--id', String(id), '--adjustment-source', '--mesh', '0', '-o', 'wrong.psd']
  run(invalid, {error:'INVALID_ARGUMENT'})
  const fromScratch = run([...make, ...flags,'-o','protected.psd'])
  const fresh = fromScratch.layers.find(l=>l.type==='smart')
  assert.equal(fresh.smart.adjustmentSource.format,'psb')
  const client = new Client({name:'protector',version:'1.0.0'})
  await client.connect(new StdioClientTransport({command:process.execPath,args:[entry,'mcp','--root',dir]}))
  const call=(name,data)=>client.callTool({name:'photosuper_'+name,arguments:data})
  try {
    const tools=(await client.listTools()).tools
    assert.ok(tools.find(t=>t.name==='photosuper_apply').inputSchema.properties.protectAdjustments)
    assert.ok(tools.find(t=>t.name==='photosuper_extract').inputSchema.properties.adjustmentSource)
    const opts={input,ops:[],protectAdjustments:true,photoshop16:true}
    const peek=await call('apply',{...opts,dryRun:true,format:'PSB'})
    assert(!peek.isError,peek.content[0].text)
    assert.deepEqual(peek.structuredContent.protection,done.protection)
    const output = 'native.psb'
    const made=await call('apply',{...opts,output})
    assert(!made.isError,made.content[0].text)
    const image=await call('render',{input:output})
    assert.deepEqual(decodePng(Buffer.from(peek.content[1].data,'base64')).data,
      decodePng(Buffer.from(image.content[1].data,'base64')).data)
    const unique=await call('extract',{input:output,id,adjustmentSource:true,output:'inner.psd'})
    assert(!unique.isError,unique.content[0].text)
    assert.deepEqual(readFileSync(at('inner.psd')),readFileSync(at('look-only.psd')))
    const change = {op:'editContents',id,ops:[
      {op:'editAdjustment',id:inner,kind,settings:{'midtones.cyanRed':-32}},
    ]}
    const updated=await call('apply',{input:output,output:'update.psd',ops:[change]})
    assert(!updated.isError,updated.content[0].text)
    const result=await call('extract',{input:'update.psd',id,adjustmentSource:true,output:'updated.psd'})
    assert(!result.isError,result.content[0].text)
    const changed=run(['inspect','updated.psd']).layers.find(l=>l.id===inner)
    assert.equal(changed.settings['midtones.cyanRed'],-32)
    const fail=await call('apply',{...opts,appearance:true,output:'wrong.psd'})
    assert(fail.isError&&!existsSync(at('wrong.psd')))
    const notProtected=await call('extract',{input:'object.psd',id:wrapper.layers.find(l=>l.type==='smart').id,
      adjustmentSource:true,output:'invalid.psd'})
    assert(notProtected.isError&&!existsSync(at('invalid.psd')))
    assert.deepEqual(readFileSync(at(input)),source)
  }finally{await client.close()}
})

test('CLI and MCP edit native shape inks with matching schemas and previews', async (t) => {
  const { dir, run, at } = fixture(t)
  const input = 'press.psb'
  const color = { c: 83, m: 37.5, y: 29.4, k: 5.2 }
  const strokeColor = { c: 0, m: 0, y: 0, k: 100 }
  const op = {
    op: 'shape', kind: 'rectangle', x: 5, y: 4, width: 30, height: 17,
    strokeWidth: 2, color, strokeColor,
  }
  const args = ['new', '--width', '40', '--height', '25', '--mode', 'CMYK', '--depth', '16', '--ops']
  run([...args, JSON.stringify([op]), '-o', input])
  const row = run(['inspect', input]).layers.find((l) => l.vector)
  assert.deepEqual(row.vector.nativeColor, color)
  assert.deepEqual(row.vector.nativeStrokeColor, strokeColor)
  for (const bad of [{ c: 1 }, { ...color, c: 101 }, { ...color, x: 1 }]) {
    run([...args, JSON.stringify([{ ...op, color: bad }]), '--dry-run'], { error: 'INVALID_ARGUMENT' })
  }
  const client = new Client({ name: 'shape-ink', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const call = (name, args) => client.callTool({ name: 'photosuper_' + name, arguments: args })
    const guide = (await call('operations', { op: 'editShape', field: 'strokeColor' })).structuredContent
    assert.equal(guide.schema.anyOf[2].properties.a.minimum, -128)
    const ops = [{ op: 'editShape', id: row.id, color: strokeColor, strokeColor: color }]
    const output = 'next.psd'
    const trial = await call('apply', { input, ops, dryRun: true })
    assert.deepEqual(trial.structuredContent.layers.find((l) => l.vector).vector.nativeColor, strokeColor)
    const result = await call('apply', { input, output, ops })
    assert.ok(!result.isError, result.content[0].text)
    assert.deepEqual(run(['inspect', output]).layers.find((l) => l.vector).vector.nativeStrokeColor, color)
    const lab = { l: 44.41, a: -11, b: 102.2 }
    const wrong = await call('apply', { input, ops: [{ ...ops[0], color: lab }], output: 'bad.psd' })
    assert.ok(wrong.isError)
    assert.equal(existsSync(at('bad.psd')), false)
    const l = await call('new', { width: 40, height: 25, mode: 'Lab', dryRun: true,
      ops: [{ ...op, color: lab, strokeColor: '#667788' }] })
    assert.deepEqual(l.structuredContent.layers.find((r) => r.vector).vector.nativeColor, lab)
    const gradient = { method: 'classic', stops: [{ color }, { color: strokeColor }] }
    const outline = { ...gradient, reverse: true, angle: -21 }
    const next = [{ op: 'editShape', id: row.id, gradient, strokeGradient: outline }]
    const draft = await call('apply', { input, ops: next, dryRun: true })
    assert.ok(!draft.isError, draft.content[0].text)
    const vector = draft.structuredContent.layers.find((r) => r.vector).vector
    assert.deepEqual(vector.gradient.stops[0].nativeColor, color)
    assert.deepEqual(vector.strokeGradient.stops[1].nativeColor, strokeColor)
    assert.equal(vector.strokeGradient.angle, -21)
    vector.strokeGradient.stops[1].nativeColor.k = 92.25
    const save = await call('apply', { input, output: 'outline.psb',
      ops: [{ ...next[0], strokeGradient: vector.strokeGradient }] })
    assert.ok(!save.isError, save.content[0].text)
    const saved = run(['inspect', 'outline.psb']).layers.find((r) => r.vector).vector
    assert.equal(saved.gradient.stops[1].nativeColor.k, 100)
    assert.equal(saved.strokeGradient.stops[1].nativeColor.k, 92.25)
    run([...args, JSON.stringify([{ op: 'gradientLayer', color, end: strokeColor }]), '-o', 'ramp.psd'])
    const ramp = run(['inspect', 'ramp.psd']).layers.find((r) => r.vector).vector.gradient
    assert.deepEqual(ramp.stops.map((s) => s.nativeColor), [color, strokeColor])
    const mixed = { stops: [{ color }, { color: lab }] }
    const invalid = await call('apply', { input, output: 'mixed.psd',
      ops: [{ ...next[0], strokeGradient: mixed }] })
    assert.ok(invalid.isError)
    assert.equal(existsSync(at('mixed.psd')), false)
  } finally {
    await client.close()
  }
})

test('CLI and MCP raster paint accept press and Lab colors on pixel targets only', async (t) => {
  const { dir, run, at } = fixture(t)
  const black = { c: 0, m: 0, y: 0, k: 100 }, paper = { ...black, k: 0 }
  const ops = [
    { op: 'fill', id: '$base', color: paper },
    { op: 'bucket', id: '$base', x: 10, y: 12, color: black, tolerance: 0 },
    { op: 'select', kind: 'rectangle', x: 3, y: 3, width: 32, height: 17 },
    { op: 'gradient', id: '$base', color: black, end: paper, line: [3, 5, 33, 5] },
    { op: 'strokeSelection', id: '$base', color: black, width: 2, position: 'inside' },
  ]
  run(['new', '--mode', 'CMYK', '--width', '40', '--height', '24', '--depth', '16',
    '--ops', JSON.stringify(ops), '-o', 'paint.psb'])
  const { scanPSD } = await import('../core/preserve.js')
  const { layerBytes } = await import('../core/pixel-preservation.js')
  const file = readFileSync(at('paint.psb'))
  const scan = scanPSD(file)
  assert.equal(scan.depth, 16)
  assert.equal(scan.mode, 4)
  const plates = (bytes) => {
    const s = scanPSD(bytes)
    return [0, 1, 2, 3].map((id) =>
      layerBytes(bytes, s.records[0].channels.find((c) => c.id === id), 40, 24, 16, s.psb))
  }
  const verifyBlack = (bytes) => {
    const [c, m, y, k] = plates(bytes)
    for (const plane of [c, m, y]) assert.ok(plane.every((value) => value === 255))
    assert.ok(new Set(k).size > 8)
  }
  verifyBlack(file)
  const client = new Client({ name: 'area-native', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const call = (name, args) => client.callTool({ name: 'photosuper_' + name, arguments: args })
    const op = { op: 'fill', id: '$base', color: { l: 45.28, a: -87, b: 73.11 } }
    const trial = await call('new', { width: 40, height: 24, mode: 'Lab', depth: 16, ops: [op], dryRun: true })
    assert.ok(!trial.isError, trial.content[0].text)
    for (const bad of [op, { ...op, color: paper, target: 'mask' }]) {
      const result = await call('apply', { input: 'paint.psb', output: 'bad.psd', ops: [bad] })
      assert.ok(result.isError)
      assert.equal(existsSync(at('bad.psd')), false)
    }
    const edit = { op: 'gradient', id: '$base', gradient: { stops: [{ color: black },
      { color: '#777777', nativeColor: { ...black, k: 52.8 } }] } }
    const result = await call('apply', { input: 'paint.psb', output: 'next.psd', ops: [edit] })
    assert.ok(!result.isError, result.content[0].text)
    verifyBlack(readFileSync(at('next.psd')))
  } finally {
    await client.close()
  }
})

test('sampled plate values can be reused by a CLI brush and an MCP fill', async (t) => {
  const { dir, run, at } = fixture(t)
  const sample = { mode: 'CMYK', depth: 16, channels: [4, 111, 1817, 4905] }
  const ops = [{ op: 'fill', color: sample, id: '$base', selection: { x: 5, y: 4, width: 20, height: 20 } }]
  run(['new', '--width', '64', '--height', '32', '--depth', '16', '--mode', 'CMYK',
    '--ops', JSON.stringify(ops), '-o', 'source.psb'])
  const measure = (file, x) => run(['measure', file, '--kind', 'sampler',
    '--points', JSON.stringify([{ x, y: 15 }])]).rows[0].pixelColor
  const color = measure('source.psb', 14)
  assert.deepEqual(color, sample)
  const stroke = { op: 'stroke', id: '$base', color, brush: { shape: 'pencil' },
    size: 11, points: [[37, 15], [55, 15]] }
  run(['apply', 'source.psb', '--ops', JSON.stringify([stroke]), '-o', 'line.psd'])
  assert.deepEqual(measure('line.psd', 49), sample)
  const client = new Client({ name: 'device-sample', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const call = (name, args) => client.callTool({ name: 'photosuper_' + name, arguments: args })
    const again = await call('measure', { input: 'line.psd', kind: 'sampler', points: [{ x: 49, y: 15 }] })
    const same = again.structuredContent.rows[0].pixelColor
    assert.deepEqual(same, sample)
    const done = await call('apply', { input: 'line.psd', output: 'solid.psd',
      ops: [{ op: 'fill', id: '$base', color: same }] })
    assert.ok(!done.isError, done.content[0].text)
    assert.deepEqual(measure('solid.psd', 2), sample)
    const bad = await call('apply', { input: 'line.psd', output: 'invalid.psd',
      ops: [{ ...stroke, color: { ...sample, depth: 8 } }] })
    assert.ok(bad.isError)
    assert.ok(!existsSync(at('invalid.psd')))
  } finally {
    await client.close()
  }
})

test('CLI and MCP preview and save exact native wand selections and fill the same color island', async (t) => {
  const { dir, run, at } = fixture(t)
  const native = (k) => ({ mode: 'CMYK', depth: 8, channels: [0, 0, 0, k] })
  const ops = [
    { op: 'fill', id: '$base', color: native(2) },
    { op: 'fill', id: '$base', color: native(76), selection: {x: 32, y: 0, width: 32, height: 24} },
  ]
  run(['new', '--width', '64', '--height', '24', '--mode', 'CMYK', '--ops', JSON.stringify(ops), '-o', 'press.psd'])
  const sample = { id: '$base', x: 12, y: 10, tolerance: 0, sampleSize: 3, colorMatch: 'channels', merged: true }
  const selection = { op: 'select', kind: 'wand', ...sample }
  const preview = run(['selection', 'press.psd', '--ops', JSON.stringify([selection]), '--view', 'mask', '-o', 'mask.png'])
  assert.equal(preview.selection.area, 32*24)
  const client = new Client({name:'native-wand',version:'1'})
  await client.connect(new StdioClientTransport({command:process.execPath, args:[entry,'mcp','--root',dir]}))
  try {
    const call = (name, args) => client.callTool({ name: 'photosuper_'+name, arguments: args })
    for(const [colorMatch, width] of [['photoshop',64],['channels',32]]) {
      const seen=await call('selection',{input:'press.psd',view:'mask',ops:[{...selection,colorMatch}]})
      assert.ok(!seen.isError,seen.content[0].text)
      assert.equal(seen.structuredContent.selection.width,width)
      assert.equal(seen.content[1].mimeType,'image/png')
    }
    const fill={ op:'bucket',...sample,color:native(232) }
    const written=await call('apply',{input:'press.psd', output:'fill.psb',
      ops:[selection,{op:'saveSelection',name:'Native'},{op:'select',kind:'none'},fill]})
    assert.ok(!written.isError,written.content[0].text)
    const report=run(['measure','fill.psb','--kind','sampler','--points',JSON.stringify([{x:10,y:10},{x:50,y:10}])])
    assert.deepEqual(report.rows.map(r=>r.pixelColor),[native(232),native(76)])
    for(const bad of [{...selection,colorMatch:'off'},{...fill,sampleSize:200}]){
      const rejected=await call('apply',{input:'press.psd',output:'bad.psd',ops:[bad]})
      assert.ok(rejected.isError)
      assert.ok(!existsSync(at('bad.psd')))
    }
  } finally {
    await client.close()
  }
})

test('CLI and MCP share grow and similar settings across a saved selection channel', async (t) => {
  const { dir, run, at } = fixture(t)
  const ops = [0, 20, 40].map((x) => ({
    op: 'fill', id: '$base', color: { mode: 'RGB', depth: 16, channels: [34562, 25800, x === 20 ? 151 : 150] },
    selection: { x, y: 0, width: 20, height: 24 },
  }))
  run(['new', '--width', '60', '--height', '24', '--depth', '16', '--ops', JSON.stringify(ops), '-o', 'row.psb'])
  const seed = { op: 'select', kind: 'rectangle', x: 3, y: 5, width: 3, height: 2 }
  const match = { op: 'select', kind: 'grow', id: '$base', colorMatch: 'channels', tolerance: 0, merged: false }
  const preview = (input, steps) => run(['selection', input, '--ops', JSON.stringify(steps), '--view', 'mask', '-o', input + '.png'])
  assert.equal(preview('row.psb', [seed, match]).selection.area, 20 * 24)
  const client = new Client({ name: 'similar', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const call = (tool, args) => client.callTool({ name: 'photosuper_' + tool, arguments: { input: 'row.psb', ...args } })
    const similar = { ...match, kind: 'similar' }
    const seen = await call('selection', { view: 'mask', ops: [seed, similar] })
    assert.ok(!seen.isError, seen.content[0].text)
    assert.equal(seen.structuredContent.selection.area, 40 * 24)
    const result = await call('apply', { output: 'picked.psd', ops: [seed, match, similar, { op: 'saveSelection', name: 'Matched' }] })
    assert.ok(!result.isError, result.content[0].text)
    assert.equal(preview('picked.psd', [{ op: 'select', kind: 'channel', index: 0 }]).selection.area, 40 * 24)
    for (const steps of [[match], [seed, { ...similar, tolerance: 0.5 }], [seed, { ...match, colorMatch: 'invalid' }]]) {
      const bad = await call('apply', { output: 'invalid.psd', ops: steps })
      assert.ok(bad.isError)
      assert.ok(!existsSync(at('invalid.psd')))
    }
  } finally {
    await client.close()
  }
})

test('CLI and MCP interpret explicit sRGB colors consistently on a P3 canvas', async (t) => {
  const { dir, run, at } = fixture(t)
  const color = { screen: '#af5248' }
  const fill = { op: 'fill', id: '$base', color }
  const ops = [{ op: 'colorProfile', action: 'assign', profile: 'display-p3' }, fill]
  run(['new', '--width', '44', '--height', '24', '--ops', JSON.stringify(ops), '-o', 'p3.psd'])
  const sample = (file) => run(['measure', file, '--kind', 'sampler',
    '--points', JSON.stringify([{ x: 20, y: 10 }])]).rows[0]
  const first = sample('p3.psd')
  assert.deepEqual(first.pixelColor.channels, [163, 87, 76])
  assert.equal(first.hex, color.screen)
  const client = new Client({ name: 'screen-sample', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const apply = (stroke, output) => client.callTool({ name: 'photosuper_apply',
      arguments: { input: 'p3.psd', output, ops: [stroke] } })
    const stroke = { op: 'stroke', id: '$base', color: { screen: '#4284ab' },
      size: 10, points: [[7, 10], [38, 10]], brush: { shape: 'pencil' } }
    const written = await apply(stroke, 'line.psb')
    assert.ok(!written.isError, written.content[0].text)
    assert.deepEqual(sample('line.psb').pixelColor.channels, [83, 130, 167])
    for (const invalid of [{ ...first.pixelColor, ...color }, { screen: 'red' }]) {
      const rejected = await apply({ ...fill, color: invalid }, 'invalid.psd')
      assert.ok(rejected.isError)
      assert.ok(!existsSync(at('invalid.psd')))
    }
  } finally {
    await client.close()
  }
})

test('CLI raster rectangles and MCP ellipses retain native black and validate edge settings', async (t) => {
  const { dir, run, at } = fixture(t)
  const color = { mode: 'CMYK', depth: 16, channels: [65535, 65535, 65535, 3127] }
  const ops = [{ op: 'rect', color, x: 2, y: 2, width: 8, height: 12 }]
  run(['new', '--width', '84', '--height', '52', '--mode', 'CMYK', '--depth', '16',
    '--ops', JSON.stringify(ops), '-o', 'rect.psb'])
  const sample = (file, x) => run(['measure', file, '--kind', 'sampler',
    '--points', JSON.stringify([{ x, y: 9 }])]).rows[0].pixelColor
  assert.deepEqual(sample('rect.psb', 5), color)
  const client = new Client({ name: 'pixel-ellipse', version: '1' })
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [entry, 'mcp', '--root', dir] }))
  try {
    const apply = (op, output) => client.callTool({ name: 'photosuper_apply',
      arguments: { input: 'rect.psb', output, ops: [op] } })
    const op = { op: 'ellipse', x: 23, y: 4, width: 51, height: 29, antialias: false, color }
    const saved = await apply(op, 'ellipse.psd')
    assert.ok(!saved.isError, saved.content[0].text)
    assert.deepEqual(sample('ellipse.psd', 49), color)
    for (const invalid of [{ color: { ...color, depth: 8 } }, { antialias: 0 }]) {
      assert.ok((await apply({ ...op, ...invalid }, 'bad.psd')).isError)
      assert.ok(!existsSync(at('bad.psd')))
    }
  } finally {
    await client.close()
  }
})
