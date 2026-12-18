// Integration test for the packaged binary, native DPAPI storage, WebView2
// and a loopback-only multipart image service. Never reads a real API key.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { packageTrial } from './package-trial.js'
import assert from 'node:assert/strict'
import '../../cli/engine.js'
import { applyOperation, openDocument, createDocument, saveDocument, renderDocument } from '../../core/document.js'
import { inpaintPlan, verifyEdit } from '../../core/inpaint.js'
import { surface } from '../../core/surface.js'
import { testService } from '../../tests/edit-fixture.js'
import { encodePng } from '../../core/png-pixels.js'

const {cwd,at} = packageTrial('edit-windows','EditRegions')
copyFileSync('windows/tests/inpaint-page.js',at('page.js'))

const doc = createDocument(1200,960,'#193855')
const canvas = surface(460,460), ctx = canvas.getContext('2d')
const colors = ctx.createImageData(460,460)
let seed = 721991
// Non-compressible input and reply exercise the multiple-message paths.
for(let i=0;i<colors.data.length;i++)
  colors.data[i] = i%4===3 ? 255 : (seed=seed*16807%2147483647)&255
ctx.putImageData(colors,0,0)
applyOperation(doc,{op:'image',name:'Target',canvas,x:360,y:270})
const bytes = saveDocument(doc)
writeFileSync(at('input.psd'),bytes)
const data = new Uint8Array(1024*1024*4)
for(let i=0;i<data.length;i++)
  data[i] = i%4===3 ? 255 : (seed=seed*16807%2147483647)&255
const provider = await testService(encodePng({width:1024,height:1024,data}))
let closed = false
async function listen() {
  while (!closed) {
    const [event] = await provider.next()
    if (event.model==='pending') {
      writeFileSync(at('pending'),'received')
      break
    }
  }
}
listen().catch(error=>{ if (!closed) console.error(error.message) })
try {
  const r = await promisify(execFile)(at('PhotoSuper.Smoke.exe'),[provider.url],
    {cwd,windowsHide:true,encoding:'utf8',timeout:185000})
  console.log(r.stdout.trim())
  assert.deepEqual(provider.requests.map(x=>x.model),['demo','redirect','denied','pending','demo'])
  for(const r of provider.requests) {
    assert.equal(r.path,'/v1/images/edits')
    assert.ok(r.authorized && !r.cookies)
    assert.equal(r.n,'1')
    assert.equal(r.quality,'low')
    assert.equal(r.size,'1024x1024')
    assert.equal(r.format,'png')
    assert.equal(r.prompt,'薄荷绿玻璃，保留光影')
    assert.ok(r.mask.binary && r.mask.opaque && r.mask.clear && r.mask.width===1024 && r.mask.height===1024)
    assert.ok(!r.image.clear && r.image.binary && r.image.width===1024 && r.image.height===1024)
  }
  const raw = readFileSync(at('result.psd'))
  assert.ok(!raw.includes('test-value') && !raw.includes(provider.url))
  assert.deepEqual(readFileSync(at('input.psd')),Buffer.from(bytes))
  const reopened = openDocument(raw)
  const plan = inpaintPlan(openDocument(bytes), {x:360,y:270,width:460,height:460})
  const stats = verifyEdit(plan,reopened)
  assert.equal(reopened.layers.at(-1).name,'AI 局部重绘')
  assert.ok(stats.changed>211500)
  assert.equal(renderDocument(reopened).width,1200)
  console.log('Windows inpaint passed', stats, cwd)
} catch(error) {
  console.error('Received requests',provider.requests.map(r=>r.model||r.invalid))
  throw error
} finally {
  closed = true
  provider.close()
}
