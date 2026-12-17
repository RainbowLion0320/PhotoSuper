import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { strict as assert } from 'node:assert'
import '../cli/engine.js'
import { openDocument, flatten, createDocument, applyOperation, saveDocument } from '../core/document.js'
import { adjustmentSource } from '../core/adjustment-source.js'
import { extractAsset } from '../core/linked-data.js'
import { fontRanges } from '../core/type-search.js'
import { typeOptions } from '../core/text-style.js'
import { decodePng, encodePng } from '../core/png-pixels.js'
import { straightData } from '../core/precision.js'
import { scanPSD } from '../core/preserve.js'
import { resources } from '../core/resources.js'
import { readThumbnail } from '../core/thumbnail.js'

const edits = process.argv.slice(2)
const msi = edits[0] === '--msi'
if (msi) edits.shift()
if (edits.length && (edits.length !== 2 || !['--edits', '--zip64'].includes(edits[0])))
  throw Error('Usage: npm run win:smoke -- [--msi] [--edits NATIVE_EDITS_DIRECTORY | --zip64 MIGRATION.zip]')
const native = edits[0] === '--edits' ? resolve(edits[1]) : null
const zip64 = edits[0] === '--zip64' ? resolve(edits[1]) : null
function unpack() {
  if (msi) {
    const result = spawnSync('powershell.exe', [
      '-NoLogo', '-NonInteractive', '-NoProfile', '-File', 'windows/setup/verify.ps1',
    ], { windowsHide: true, encoding: 'utf8', timeout: 120000 })
    if (result.error) throw result.error
    if (result.status !== 0) throw Error(result.stderr || result.stdout)
    console.log(result.stdout.trim())
    const exe = resolve(result.stdout.trim().split(/\r?\n/).at(-1))
    if (!exe.startsWith(resolve('output/installer-')) || !exe.endsWith('\\PhotoSuper.exe') || !existsSync(exe))
      throw Error('Expected an isolated administrative image')
    return dirname(exe)
  }
  const file = readFileSync('build/PhotoSuper-Windows-x64.zip')
  const archive = unzipSync(file)
  mkdirSync('output', { recursive: true })
  const dir = mkdtempSync(resolve('output/windows-'))
  for (const [name, data] of Object.entries(archive)) {
    assert.match(name, /^PhotoSuper\/[\w.-]+\.(exe|config|dll|txt)$/)
    writeFileSync(join(dir, name.split('/')[1]), data)
  }
  return dir
}
const dir = unpack()
const run = (cmd, args) => {
  const result = spawnSync(cmd, args, { windowsHide: true, stdio: 'inherit', cwd: dir, timeout: zip64 ? 2100000 : native ? 180000 : 90000 })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error('Windows smoke test failed in ' + dir)
}
run(process.execPath, [resolve('tests/migration-fixture.js')])
run(process.execPath, [resolve('tests/migration-batch-fixture.js')])
run(process.execPath, [resolve('tests/protection-migration.js')])
run(process.execPath, [resolve('tests/font-migration.js')])
run(process.execPath, [resolve('tests/library-fixture.js')])
run(process.execPath, [resolve('tests/subject-fixture.js')])
run(process.execPath, [resolve('tests/inline-text-fixture.js')])
const press = createDocument(40, 28, '#ce9235', { mode: 'CMYK' })
writeFileSync(join(dir, '印刷输入.psd'), saveDocument(press))
const largePress = saveDocument(press, {psb: true})
writeFileSync(join(dir, '印刷大稿.psb'), largePress)
const master = createDocument(98, 58, '#549cce', { depth: 16, mode: 'Grayscale' })
applyOperation(master, { op: 'adjustment', kind: 'color balance', settings: { 'midtones.cyanRed': 44 } })
const guardOriginal = saveDocument(master)
writeFileSync(join(dir, '调整原稿.psd'), guardOriginal)
const samples = Uint16Array.from({ length: 257 * 67 * 4 }, (_, i) => (i * 433 + 12557) & 65535)
samples[3] = 0
writeFileSync(join(dir, '原始.png'), encodePng({ width: 257, height: 67, data: samples }))
const fx = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319')
run(join(fx, 'csc.exe'), [
  '/nologo', '/platform:x64', '/target:exe', '/out:PhotoSuper.Smoke.exe',
  '/reference:PhotoSuper.exe,Microsoft.Web.WebView2.WinForms.dll,Microsoft.Web.WebView2.Core.dll',
  '/codepage:65001', resolve('windows/tests/Smoke.cs'), resolve('windows/tests/Board.cs'),
  resolve('windows/tests/Vault.cs'), resolve('windows/tests/Menus.cs'),
  resolve('windows/tests/Recent.cs'), resolve('windows/tests/Smart.cs'), resolve('windows/tests/Type.cs'),
  resolve('windows/tests/Launch.cs'), resolve('windows/tests/Colors.cs'), resolve('windows/tests/Updates.cs'),
])
if (zip64) {
  console.log('Testing ZIP64 in ' + dir)
  run(join(dir, 'PhotoSuper.Smoke.exe'), [resolve('validation/photoshop/cases'), '--zip64', zip64])
  console.log('ZIP64 package smoke test passed: ' + dir)
  process.exit(0)
}
run(join(dir, 'PhotoSuper.Smoke.exe'), [resolve('validation/photoshop/cases'), '--save-session'])
run(join(dir, 'PhotoSuper.Smoke.exe'), [resolve('validation/photoshop/cases'), '--launch'])
run(join(dir, 'PhotoSuper.Smoke.exe'), [resolve('validation/photoshop/cases'), ...(native ? [native] : [])])
if (existsSync(join(dir, '印刷原样.psb')))
  assert.deepEqual(readFileSync(join(dir, '印刷原样.psb')), Buffer.from(largePress))
assert.deepEqual(readFileSync(join(dir, '调整原稿.psd')), Buffer.from(guardOriginal))
for (const name of ['分层交付.psb', '调整重开.psb']) {
  const saved = openDocument(readFileSync(join(dir, name)))
  assert(saved.psb && saved.layers.length === 2 && saved.layers[0].type === 'smart')
  const raw = adjustmentSource(extractAsset(saved, saved.layers[0]).data)
  const contents = openDocument(raw)
  const target = contents.layers[1]
  assert.equal(target.adjustment.type, 'color balance')
  assert.equal(Math.round(target.opacity * 100), name === '分层交付.psb' ? 100 : 49)
  if (name === '调整重开.psb') assert.deepEqual(Buffer.from(raw), readFileSync(join(dir, '提取调整源稿.psd')))
}
const inline = openDocument(readFileSync(join(dir, '画布改字.psd')))
const label = inline.layers.find(l=>l.name==='Label')
assert.equal(inline.depth,16)
assert.equal(label.text.text,'春日 29.80 extra')
assert.equal(label.blendMode,'screen')
assert.equal(label.mask.right,411)
const frame = openDocument(readFileSync(join(dir, '段落文字.psd'))).layers.find(l=>l.type==='text').text
assert.equal(frame.text,'春日客房\nBreakfast included\nCheck out at noon')
assert.equal(frame.style.font.name,'MicrosoftYaHei')
assert.equal(frame.shapeType,'box')
assert(Math.abs(frame.boxBounds[2]-405)<3 && frame.boxBounds[3]>100)
assert(frame.textPath?.data?.type===1)
assert.equal(frame.style.fontSize,48)
assert(frame.boxBounds[3]+frame.transform[5]<=480)
const spaced = openDocument(readFileSync(join(dir, '字偶距.psd')))
const t = spaced.layers.find(l=>l.type==='text').text
assert.equal(t.text,frame.text)
assert.equal(typeOptions(t,0).kernMode,'optical')
assert.equal(typeOptions(t,6).kerning,120)
assert.equal(typeOptions(t,7).kerning,0)
const pairs = spaced.textDocument.objects[t.index][0][8][0]
assert.deepEqual(pairs.map(row=>[row[1],row[0][0]]),[[5,undefined],[1,120],[t.text.length-5,undefined]])
const isolated = openDocument(readFileSync(join(dir, '主体蒙版.psd')))
const matte = isolated.layers[0].mask
assert(matte && matte.right-matte.left<264 && matte.bottom-matte.top<264)
const maskPixels=matte.canvas.getContext('2d').getImageData(0,0,matte.canvas.width,matte.canvas.height)
const solid=maskPixels.data.reduce((total,v,i)=>total+Number(i%4===0&&v>127),0)
assert(Math.abs(solid-Math.PI*116**2)<300,'offline subject contour')
const workbook = readFileSync(join(dir, '文稿清单.json'), 'utf8')
assert.deepEqual(readFileSync(join(dir, '名片.psdt')), readFileSync('validation/photoshop/cases/type.psd'))
for (const [file, expected] of [
  ['模板作品.psd', 'Windows Template'], ['最近重编.psd', 'Windows Recent'], ['连续打开.psd', 'Restored from Explorer'],
]) {
  const stack = flatten(openDocument(readFileSync(join(dir, file))).layers)
  assert.equal(stack.find((l) => l.name === 'TypeTarget').text.text, expected)
}
for (const expected of ['thumbnail-test.psd','profile.psb','pdf-text.pdf','tiff-smart.tif'])
  assert.ok(workbook.includes(expected))
const deliveries = unzipSync(readFileSync(join(dir, '迁移保护.zip')))
const delivery = JSON.parse(new TextDecoder().decode(deliveries['migration.json']))
assert.deepEqual(delivery.summary, { inputs: 7, copies: 6, failed: 1, review: 0, embedded: 0, typeLayers: 6,
  thumbnails: 6, atRisk: 8, protectedAdjustments: 6 })
assert.match(delivery.files.find(r => r.status === 'failed').error, /图层切片/)
for (const item of delivery.files.filter(r => r.protection)) {
  assert.equal(item.protection.display.max, 0)
  const d = openDocument(deliveries[item.output])
  assert.equal(d.layers.length, 2)
  assert.deepEqual(fontRanges(d.layers[1].text).map(r => r.font), ['Arial-BoldMT'])
  const inner = openDocument(adjustmentSource(d.assets.find(a => a.id === d.layers[0].placedLayer.id).data))
  assert.equal(inner.layers[2].adjustment.vibrance, 58)
  if (d.mode === 'CMYK') {
    assert.equal(!!item.workingProfile, existsSync(join(dir, 'output/playwright/delivery/print.csf')))
    assert.ok(!inner.profile && !d.profile)
  }
}
const migrated = unzipSync(readFileSync(join(dir, '迁移文稿.zip')))
const inventory = JSON.parse(new TextDecoder().decode(migrated['migration.json']))
assert.deepEqual(inventory.summary, {inputs:6, copies:7, failed:1, review:0, embedded:14, typeLayers:7, thumbnails:7})
for(const item of inventory.files.filter(r=>r.output)) {
  const copy = openDocument(migrated[item.output])
  assert.equal(flatten(copy.layers).filter(l=>l.placedLayer).length,3)
  assert.equal(copy.assets.filter(a=>a.data && !a.linkedFile).length,2)
  assert.deepEqual(fontRanges(copy.layers.at(-1).text).map(r=>r.font), ['Arial-BoldMT'])
}
for (const [name, text] of [['包内编辑', 'Archive check'], ['包内重开', 'Archive verified']]) {
  const copy = openDocument(readFileSync(join(dir, name + '.psb')))
  assert(copy.psb)
  assert.equal(copy.layers.at(-1).text.text, text)
  assert.equal(copy.layers.filter(l => l.placedLayer).length, 3)
  assert.equal(copy.layers.filter(l => l.mask).length, 1)
  assert.equal(copy.assets.filter(a => a.data && !a.linkedFile).length, 2)
}
const chunks = unzipSync(readFileSync(join(dir,'迁移分块.zip')))
for (const name of ['A','B'])
  assert.deepEqual(Buffer.from(chunks['Projects/'+name+'.psd']),readFileSync('validation/photoshop/cases/panorama.psd'))
const before = readFileSync(join(dir,'output/playwright/thumbnail-test.psd'))
const remapped = openDocument(readFileSync(join(dir, '字体替换.psd')))
const names = new Map(flatten(remapped.layers).filter(l=>l.text).map(l=>[l.name,fontRanges(l.text).map(r=>r.font)]))
assert.deepEqual(names.get('FIELD NOTES'), ['ArialMT'])
assert.deepEqual(names.get('Alpha Bravo Gamma'), ['Georgia','ArialMT','Georgia','Arial-ItalicMT'])
assert.deepEqual(names.get('NORTH'), ['MicrosoftYaHei-Bold'])
assert.deepEqual(names.get('Alpine study'), ['ArialMT'])
if (existsSync(join(dir,'修补缺字.psd'))){
  const d = openDocument(readFileSync(join(dir, '修补缺字.psd')))
  const {text}=d.layers.find(l=>l.text)
  assert.deepEqual(fontRanges(text).map(r=>[r.font,text.text.slice(r.start,r.end)]),[
    ['ArialMT','Paris '],['MicrosoftYaHei','汉字'],['ArialMT',' 2026']
  ])
}
const repaired = readFileSync(join(dir,'更新预览.psd'))
const originalLayers = (bytes) => bytes.subarray(scanPSD(bytes).layerMask)
const thumb = (bytes) => readThumbnail(resources(bytes, scanPSD(bytes)).find((r) => r.id === 1036).payload)
assert.deepEqual(originalLayers(repaired),originalLayers(before))
assert.equal(thumb(repaired).width,160)
assert.ok(thumb(repaired).data[0]>220)
const region = readFileSync(join(dir,'分区原层.psd'))
const doc = openDocument(region)
assert.equal(doc.layers.length, 2)
assert.deepEqual(Array.from(doc.composite.getContext('2d').getImageData(20,20,1,1).data), [21,190,122,255])
assert.ok(thumb(region).data[0]<30 && thumb(region).data[1]>170)
const joined = openDocument(readFileSync(join(dir,'连续区域.psd')))
assert.equal(joined.layers.length,2)
const rgb=(x)=>Array.from(joined.composite.getContext('2d').getImageData(x,20,1,1).data)
assert.deepEqual(rgb(20),[21,190,122,255])
assert.deepEqual(rgb(210),[21,190,122,255])
assert.deepEqual(rgb(234),[234,65,133,255])
const report = JSON.parse(readFileSync(join(dir, '迁移.json'), 'utf8'))
assert.equal(report.roundtrip.structure.count, 0)
assert.equal(report.roundtrip.metrics.changed, 0)
assert.equal(report.stats.linked, 2)
assert.equal(report.stats.embedded, 1)
assert.ok(report.fonts.some((f) => f.status === 'missing'))
const links = unzipSync(readFileSync(join(dir, '素材包.zip')))
assert.deepEqual(Object.keys(links).sort(), ['Banner.psb', 'Poster.psb', 'batch-links.psd'])
const imported = openDocument(readFileSync(join(dir, '打包嵌入.psd')))
assert.equal(imported.assets.length, 3)
for (const asset of imported.assets) {
  assert.deepEqual(Buffer.from(asset.data), readFileSync(join(dir, 'output/playwright', asset.name)))
  assert.ok(!asset.linkedFile)
}
const png = openDocument(readFileSync(join(dir, '原始导入.psd')))
assert.equal(png.depth, 16)
assert.deepEqual(straightData(png.layers[0].canvas).data, samples)
assert.deepEqual(decodePng(readFileSync(join(dir, '再次导出.png'))).data, samples)
const draft = flatten(openDocument(readFileSync(join(dir, '恢复文档.psd'))).layers)
const recovered = openDocument(readFileSync(join(dir, '恢复大型文档.psb')))
assert.equal(recovered.psb, true)
assert.equal(recovered.layers.length, openDocument(readFileSync('validation/photoshop/cases/profile.psb')).layers.length + 1)
assert.equal(draft.length, 5)
assert.equal(draft.find((l) => l.name === 'TypeTarget').text.text, 'Windows 自动恢复')
const edited = readFileSync(join(dir, '已编辑.psd'))
const back = readFileSync(join(dir, '第二次保存.psd'))
assert.deepEqual(back, edited)
const source = readFileSync('validation/photoshop/cases/type.psd')
assert.deepEqual(readFileSync(join(dir, '智能原稿.psd')), source)
const packed = openDocument(readFileSync(join(dir, '内嵌标题.psd')))
const placed = packed.layers.find((l) => l.name === 'TypeTarget')
assert.deepEqual(placed.placedLayer.transform, [22, 27, 205, 27, 205, 79, 22, 79])
const packedData = packed.assets.find((a) => a.id === placed.placedLayer.id).data
const inside = openDocument(packedData)
assert.equal(inside.psb, true)
assert.deepEqual([inside.width, inside.height, inside.layers.length], [183, 52, 1])
assert.equal(inside.layers[0].text.text, 'TYPE')
assert.equal(inside.textDocument.modern, true)
const expanded = openDocument(readFileSync(join(dir, '还原标题.psd')))
const result = flatten(expanded.layers)
const backup = result.find((l) => l.type === 'smart')
assert.ok(backup.hidden)
assert.deepEqual(expanded.assets.find((a) => a.id === backup.placedLayer.id).data, packedData)
const title = result.find((l) => l.text?.text === 'LIVE')
assert.deepEqual(title.text.transform, [1, 0, 0, 1, 24, 66])
assert.equal(result.find((l) => l.name === 'Paragraph').text.text, packed.layers.find((l) => l.name === 'Paragraph').text.text)
const textClip = openDocument(readFileSync(join(dir, '剪贴板文字.psd')))
assert.equal(textClip.layers.length, 1)
assert.equal(textClip.layers[0].text.text, 'EDIT ME')
const bitmap = openDocument(readFileSync(join(dir, '剪贴板图像.psd')))
assert.deepEqual([bitmap.width, bitmap.height], [3, 2])
assert.deepEqual(Array.from(straightData(bitmap.layers[0].canvas).data), [
  255, 0, 0, 255, 8, 40, 166, 128, 0, 0, 0, 0,
  0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 255,
])
assert.deepEqual(readFileSync(join(dir, '原稿.psd')), source)
for (const [name, text, isPsb] of [
  ['连续保存.psd', 'Windows 续存', false],
  ['连续保存.psb', 'Windows 大型文档', true],
  ['冲突另存.psb', 'Windows 关闭保存', true],
]) {
  const doc = openDocument(readFileSync(join(dir, name)))
  assert.equal(!!doc.psb, isPsb)
  assert.equal(flatten(doc.layers).find((l) => l.name === 'TypeTarget').text.text, text)
}
const paragraph = flatten(openDocument(source).layers).find((l) => l.name === 'Paragraph').text.text
for (const [name, text] of [['已编辑.psd', 'Windows 校样'], ['重开再编辑.psd', 'Windows 已重开']]) {
  const layers = flatten(openDocument(readFileSync(join(dir, name))).layers)
  assert.equal(layers.length, 5)
  assert.equal(layers.filter((l) => l.text).length, 2)
  assert.equal(layers.find((l) => l.name === 'TypeTarget').text.text, text)
  assert.equal(layers.find((l) => l.name === 'Paragraph').text.text, paragraph)
}
assert.deepEqual(readFileSync(join(dir, '原稿.psd')), source)
const pathType = openDocument(readFileSync(join(dir, '路径文字.psb')))
assert.equal(pathType.psb, true)
const curve = flatten(pathType.layers).find((l) => l.name === 'TypeTarget').text
assert.equal(curve.text, 'Curve 校样')
assert.equal(curve.textPath.data.type, 2)
const converted = openDocument(readFileSync(join(dir, '分区转换.psd')))
const wide = openDocument(readFileSync(join(dir, 'profile.psb')))
assert.equal(!!converted.psb, false)
assert.equal(converted.depth, 16)
assert.deepEqual(converted.profile.bytes, wide.profile.bytes)
assert.deepEqual(flatten(converted.layers).map((l) => l.name), flatten(wide.layers).map((l) => l.name))
for (const name of ['panorama.psd', 'profile.psb']) {
  assert.deepEqual(readFileSync(join(dir, name)), readFileSync('validation/photoshop/cases/' + name))
}
if (native) {
  for (const sample of ['adjustments', 'masks', 'multi-style', 'region-alpha', 'embedded', 'comps', 'artboards']) {
    const name = sample + '.psd'
    const input = flatten(openDocument(readFileSync(join(native, name))).layers)
    const saved = readFileSync(join(dir, 'proof', name))
    const output = flatten(openDocument(saved).layers)
    assert.equal(output.length, input.length + 1, name)
    for (const layer of input)
      assert.equal(output.find((v) => v.id === layer.id)?.name, layer.name, name)
    assert.deepEqual(readFileSync(join(dir, 'reopened', name)), saved, name)
  }
}
console.log('Windows package smoke test passed:', dir)
