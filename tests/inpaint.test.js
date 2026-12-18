import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { execute } from '../cli/engine.js'
import { Workspace, sha256 } from '../cli/files.js'
import { segmentation } from '../cli/subject.js'
import { validate } from '../cli/schema.js'
import { createDocument, applyOperation, snapshot, openDocument, saveDocument, renderDocument } from '../core/document.js'
import { surface } from '../core/surface.js'
import { verifySaved } from '../core/audit.js'
import { coverageBytes, describeSelection } from '../core/selection-mask.js'
import { decodePng } from '../core/png-pixels.js'
import { editEndpoint, editOptions, readEditReply, requestEdit } from '../core/edit-service.js'
import {
  applyEdit, checkInpaintDocument, editPacket, editSelection, eraseLocally, inpaintPlan,
  insideSelection, readEditPng, selectForEdit, verifyEdit
} from '../core/inpaint.js'
import { testReply, testService } from './edit-fixture.js'
import { craftSelection } from '../core/photocraft.js'

function scene(depth = 8) {
  const doc = createDocument(160, 120, '#162c49', { depth })
  const canvas = surface(42, 42), ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ed633f'
  ctx.beginPath()
  ctx.arc(21, 21, 19, 0, 2*Math.PI)
  ctx.fill()
  applyOperation(doc, { op:'image', name:'圆片', x:59, y:39, canvas })
  return openDocument(saveDocument(doc))
}
const region = [55, 35, 50, 50]
const rect = {x:55, y:35, width:50, height:50}
const ellipse = {op:'select', kind:'ellipse', ...rect, antialias:true}
const file = {input:'source.psd',region,provider:'file'}
const pixel = (doc, x=80, y=60) => [...renderDocument(doc).getContext('2d').getImageData(x,y,1,1).data]

function project(t) {
  const root = mkdtempSync(join(tmpdir(),'photosuper-inpaint-'))
  t.after(() => rmSync(root,{recursive:true,force:true}))
  const at = name => join(root, name)
  const source = saveDocument(scene())
  writeFileSync(at(file.input), source)
  const workspace = new Workspace(root)
  const run = args => execute('inpaint', validate('inpaint', args), workspace)
  return {root, at, run, source}
}

test('real PhotoCraft recognises a point and a bounded object, respects partial coverage and keeps original immutable', async () => {
  const doc = scene(), base = saveDocument(doc)
  const obj = {op:'select',kind:'object',merged:true,engine:'photocraft'}
  for (const area of [{...rect}, {x:80,y:60}]) {
    const found = await selectForEdit(doc,[{...obj,...area}],segmentation)
    const cropped = await craftSelection(doc,renderDocument(doc),area,segmentation)
    assert.deepEqual(coverageBytes(cropped,doc),coverageBytes(found,doc))
    const meta = describeSelection(found)
    assert.ok(meta.area > 950 && meta.area < 1320, JSON.stringify(meta))
    assert.ok(found.x>=rect.x && found.y>=rect.y && found.x+found.width<=105 && found.y+found.height<=85)
    const limit = {x:80,y:60,width:2,height:2,mask:new Uint8ClampedArray([128,0,40,255])}
    assert.deepEqual(insideSelection(doc,limit,found).mask,limit.mask)
    assert.throws(()=>insideSelection(doc,{...limit,x:0,y:0},found),/重叠/)
  }
  assert.deepEqual(saveDocument(doc),base)
  assert.ok(!doc.selection)
})

test('local PatchMatch erases on a separate masked layer in RGB 8/16, PSD and PSB survive reopening', async () => {
  for (const depth of [8,16]) {
    const doc = scene(depth), before = pixel(doc)
    const selection = await selectForEdit(doc,[ellipse],segmentation)
    const plan = inpaintPlan(doc, selection, { local:true, feather:2 })
    assert.ok(describeSelection(plan.selection).partial > 0)
    const image = await eraseLocally(plan,segmentation)
    const edit = applyEdit(plan,image)
    assert.deepEqual(pixel(doc),before)
    assert.ok(pixel(edit.doc)[0] < 60)
    assert.equal(edit.doc.layers.at(-1).name,'智能消除')
    assert.equal(edit.doc.layers.at(-1).mask.defaultColor,0)
    for (const psb of [false,true]) {
      const reopened = verifySaved(edit.doc,saveDocument(edit.doc,{psb}))
      assert.equal(reopened.depth,depth)
      assert.equal(reopened.psb,psb)
      const audit = verifyEdit(plan,reopened)
      assert.equal(audit.changedOutside,0)
      assert.ok(audit.changed > 1000 && audit.changed <= plan.count)
      const hidden = snapshot(reopened)
      applyOperation(hidden,{op:'set',id:hidden.layers.at(-1).id,visible:false})
      assert.deepEqual(pixel(hidden),before)
    }
  }
})

test('multistep mask protects holes, edge padding, transparent background and thin features when downscaled', async () => {
  const doc = createDocument(2400,88)
  const s = await selectForEdit(doc,[
    {op:'select',kind:'rectangle',x:0,y:0,width:1600,height:25},
    {op:'select',kind:'rectangle',x:10,y:10,width:20,height:8,mode:'subtract'},
    {op:'select',kind:'rectangle',x:2002,y:68,width:1,height:1,mode:'add'}
  ],segmentation)
  const plan = inpaintPlan(doc,s)
  assert.equal(plan.count,1600*25-8*20+1)
  assert.ok(plan.transparent && plan.fit.y>0)
  const ix = Math.floor((2002.5-plan.region.x)*plan.fit.width/plan.region.width)
  const iy = plan.fit.y+Math.floor(68.5*plan.fit.height/plan.region.height)
  assert.equal(plan.cut[iy*1024+ix],255)
  const packet = editPacket(plan)
  const mask = decodePng(packet.mask), image = decodePng(packet.image)
  assert.deepEqual([...image.data.slice(0,4)],[128,128,128,255])
  assert.equal(mask.data[3],255)
  assert.equal(mask.data[4*(iy*1024+ix)+3],0)
  const edit = applyEdit(plan,readEditPng(testReply(),plan))
  const reopened = verifySaved(edit.doc,saveDocument(edit.doc))
  assert.deepEqual(pixel(reopened,18,12),[0,0,0,0])
  assert.equal(pixel(reopened,2002,68)[3],255)
  assert.equal(verifyEdit(plan,reopened).changed,plan.count)
  const soft = coverageBytes(editSelection(doc,s,4),doc), hard = coverageBytes(s,doc)
  assert.ok(soft.every((v,i) => v<=hard[i]))
})

test('reject unsafe selections, unsupported modes, bad returned images and edits to protected scene pixels', async () => {
  const doc = scene()
  for (const bad of [{mode:'CMYK'},{depth:32},{fixedChannels:true},{artboards:true},{compatibility:{editable:false}}])
    assert.throws(()=>checkInpaintDocument({...doc,...bad}),/RGB/)
  assert.throws(()=>editSelection(doc,{x:0,y:0,width:160,height:120}),/部分/)
  assert.throws(()=>editSelection({width:5000,height:5000},{...rect,width:4200}),/太大/)
  await assert.rejects(selectForEdit(doc,[{op:'delete'}]),/选区操作/)
  await assert.rejects(selectForEdit(doc,[{...ellipse,mode:'subtract'}]),/先建立/)
  const plan = inpaintPlan(doc,rect)
  const image = readEditPng(testReply(),plan)
  assert.throws(()=>readEditPng(new Uint8Array(0),plan),/PNG/)
  assert.throws(()=>readEditPng(testReply(),{...plan,width:17}),/同尺寸/)
  assert.throws(()=>applyEdit(plan,{...image,height:17}),/尺寸/)
  image.data[4*plan.cut.indexOf(255)+3]=0
  assert.throws(()=>applyEdit(plan,image),/全透明/)
  const edit = applyEdit(plan,{...image,data:plan.rgba})
  applyOperation(edit.doc,{op:'set',id:doc.layers[0].id,visible:false})
  assert.throws(()=>verifyEdit(plan,edit.doc),/选区外/)
})

test('file packets are self-contained, remote-free, protect source and outputs, validate plan and report exact area', async t => {
  const {at,run,source} = project(t)
  const {result:preview} = await run({...file,dryRun:true})
  assert.equal(preview.sent,false)
  const {result:tight} = await run({...file,dryRun:true,context:5})
  assert.deepEqual(tight.crop,{x:50,y:30,width:60,height:60})
  assert.notEqual(tight.plan,preview.plan)
  assert.equal(tight.coveredPixels,preview.coveredPixels)
  const {result:packet} = await run({...file,packet:'request.zip'})
  assert.equal(preview.plan,packet.plan)
  const files = unzipSync(readFileSync(at('request.zip')))
  assert.deepEqual(Object.keys(files).sort(),['image.png','mask.png','plan.json','selection.png'])
  assert.equal(JSON.parse(new TextDecoder().decode(files['plan.json'])).inputSha256,sha256(source))
  writeFileSync(at('patch.png'),testReply())
  const input = {...file,plan:preview.plan,image:'patch.png',output:'result.psb'}
  await assert.rejects(run({...input,feather:5}),{code:'STALE_PLAN'})
  await assert.rejects(run({...input,expect:'0'.repeat(64)}),{code:'STALE_INPUT'})
  assert.ok(!existsSync(at('result.psb')))
  const {result:done} = await run(input)
  assert.deepEqual([done.verified,done.sent,done.changed,done.changedOutside,done.protectedPixels],[true,false,2500,0,16700])
  assert.equal(openDocument(readFileSync(at(input.output))).layers.length,3)
  await assert.rejects(run(input),{code:'OUTPUT_EXISTS'})
  await assert.rejects(run({...input,output:'../outside.psd'}),{code:'OUTSIDE_ROOT'})
  assert.equal(sha256(readFileSync(at(file.input))),sha256(source))
})

test('MCP remote generation requires operator permission, reserves output first and submits one authenticated edit', async t => {
  const {root,at,run,source} = project(t)
  const provider = await testService()
  t.after(() => provider.close())
  const env = {
    PHOTOSUPER_EDIT_URL:provider.url.replace('/images/edits',''), PHOTOSUPER_EDIT_MODEL:'demo',
    PHOTOSUPER_ALLOW_IMAGE_EDITS:'0', PHOTOSUPER_EDIT_KEY:'test-value'
  }
  const original = Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]))
  Object.assign(process.env,env)
  t.after(()=>{for(const [key,value] of Object.entries(original)) {
    if (value == null) delete process.env[key]
    else process.env[key] = value
  }})
  const params = {input:file.input,region,provider:'compatible',prompt:'蓝色玻璃珠，保留光照'}
  const output = 'painted.psd'
  await assert.rejects(run({...params,output}),{code:'SERVICE_DISABLED'})
  process.env.PHOTOSUPER_ALLOW_IMAGE_EDITS='1'
  await assert.rejects(run({...params,output}),{code:'PREVIEW_REQUIRED'})
  const {result,preview} = await run({...params,dryRun:true})
  assert.equal(decodePng(preview).height,1024)
  assert.equal(result.sent,false)
  assert.ok(!JSON.stringify(result).includes(env.PHOTOSUPER_EDIT_KEY))
  const generate = {...params,output,plan:result.plan}
  await assert.rejects(run({...generate,quality:'high'}),{code:'STALE_PLAN'})
  await assert.rejects(run({...generate,output:params.input}),{code:'OUTPUT_EXISTS'})
  assert.equal(provider.requests.length,0)
  const {result:done} = await run(generate)
  assert.deepEqual([done.sent,done.verified,done.changedOutside,done.layers],[true,true,0,3])
  assert.ok(!JSON.stringify(done).includes(env.PHOTOSUPER_EDIT_KEY))
  assert.ok(!readFileSync(at(output)).includes(env.PHOTOSUPER_EDIT_KEY))
  await assert.rejects(run({...generate,output:'other.psd'}),{code:'ALREADY_SENT'})
  assert.ok(!existsSync(at('other.psd')))
  assert.equal(provider.requests.length,1)
  const png = {mime:'image/png',width:1024,height:1024,opaque:true,clear:false,binary:true}
  assert.deepEqual(provider.requests[0], {
    method:'POST',path:'/v1/images/edits',authorized:true,model:'demo',prompt:params.prompt,
    quality:'low',size:'1024x1024',n:'1',format:'png',cookies:false,image:png,mask:{...png,clear:true}
  })
  process.env.PHOTOSUPER_EDIT_MODEL = 'denied'
  const plan = (await run({...params,dryRun:true})).result.plan
  await assert.rejects(run({...generate,output:'failed.psd',plan}),/拒绝访问/)
  assert.ok(!existsSync(at('failed.psd')))
  assert.equal(sha256(readFileSync(at(file.input))),sha256(source))

  const client = new Client({name:'edit-selection',version:'1'})
  const entry = fileURLToPath(new URL('../cli/index.js', import.meta.url))
  await client.connect(new StdioClientTransport({command:process.execPath,args:[entry,'mcp','--root',root],env}))
  try {
    const call = args => client.callTool({name:'photosuper_inpaint',arguments:args})
    const off = await call({...generate,output:'disabled.psd'})
    assert.ok(off.isError)
    assert.match(off.content[0].text,/SERVICE_DISABLED/)
    assert.ok((await call({...params,dryRun:true,apiKey:'forbidden'})).isError)
    const local = {input:file.input,smart:true,region}
    const dry = await call({...local,dryRun:true})
    assert.ok(!dry.isError, dry.content[0].text)
    assert.equal(dry.content[1].type,'image')
    const erase = await call({...local,plan:dry.structuredContent.plan,output:'local.psd'})
    assert.ok(!erase.isError, erase.content[0].text)
    assert.equal(erase.structuredContent.changedOutside,0)
    assert.equal(erase.structuredContent.sent,false)
    assert.equal(provider.requests.length,2)
  } finally { await client.close() }
})

test('reject secret-bearing endpoints, redirects, download links, multiple results and cancellation without retry', async t => {
  for (const url of ['file:///tmp/pic','http://example.com','https://user:pass@example.com/',
    'https://example.com/?secret','https://example.com/#fragment','https://example.com/with space'])
    assert.throws(()=>editEndpoint(url))
  assert.equal(editEndpoint('https://example.com'),'https://example.com/v1/images/edits')
  assert.throws(()=>editOptions({endpoint:'https://example.com',model:'demo',prompt:' '}))
  assert.throws(()=>readEditReply('{"data":[{},{}]}'))
  const service = await testService()
  t.after(()=>service.close())
  const packet = editPacket(inpaintPlan(scene(),rect))
  const send = (model,signal)=>requestEdit(packet,{endpoint:service.url,model,prompt:'glass'},'test-value',signal)
  await assert.rejects(send('redirect'),/未自动重试/)
  await assert.rejects(send('url'),/下载链接/)
  const signal = new AbortController()
  const parsed = service.next()
  const cancelled = assert.rejects(send('pending',signal.signal),/停止等待/)
  await parsed
  signal.abort()
  await cancelled
  assert.deepEqual(service.requests.map(r=>r.model),['redirect','url','pending'])
})
