// Run identical generated inputs in a new profile per case. Compare reports
// on the same PC and viewport. There is no absolute speed cutoff for CI.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import '../../cli/engine.js'
import { surface } from '../../core/surface.js'
import { createDocument, applyOperation, openDocument, saveDocument } from '../../core/document.js'
import { verifySaved } from '../../core/audit.js'
import { packageTrial } from './package-trial.js'

const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const args = process.argv.slice(2)
const baseline = args[0] === '--v014'
if ((baseline && args.length !== 2) || (!baseline && args.length))
  throw Error('Usage: npm run win:performance [-- --v014 path-to-v0.1.4-zip]')
const zip = readFileSync(baseline ? args[1] : 'build/PhotoSuper-Windows-x64.zip')
const archiveSha256 = hash(zip)
if (baseline) assert.equal(archiveSha256,'edd3b7e303c2bbfdd7759ddc5a434df5ad1fa8b7f8ab0c276e707ae40eca7e11')

function fixture(width,height,n,masked) {
  const doc = createDocument(width,height,'#18263d',{depth:8})
  doc.layers[0].name = 'Base'
  const bg = doc.layers[0].canvas.getContext('2d')
  const ramp = bg.createLinearGradient(0,0,width,height)
  ramp.addColorStop(0,'#d8e7ff')
  ramp.addColorStop(.65,'#6890d2')
  ramp.addColorStop(1,'#26315e')
  bg.fillStyle = ramp
  bg.fillRect(0,0,width,height)
  let seed = 982457
  const random = () => (seed = seed*16807%2147483647)/2147483647
  for (let i=1; i<n; i++) {
    const top = i === n-1, radius = Math.round((top ? .16 : .18)*height)
    const size = 2*radius, canvas = surface(size,size), ctx = canvas.getContext('2d')
    const x = top ? width/2 : radius+(width-size)*random()
    const y = top ? height/2 : radius+(height-size)*random()
    const color = ctx.createLinearGradient(0,0,size,size)
    color.addColorStop(0,['#ffdbb0','#46d8c3','#f8716e'][i%3])
    color.addColorStop(1,['#c0561b','#024a64','#711065'][i%3])
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.arc(radius,radius,radius,0,2*Math.PI)
    ctx.fill()
    const id = applyOperation(doc,{ op:'image',canvas,x:Math.round(x-radius),y:Math.round(y-radius),
      name:top ? 'Target' : 'Accent '+i })
    if (masked && i === 1) applyOperation(doc,{ op:'mask',id,x:Math.round(x-radius*.75),
      y:Math.round(y-radius),width:Math.round(radius*1.64),height:size })
  }
  const bytes = saveDocument(doc)
  verifySaved(doc,bytes)
  return bytes
}

for (const [width,height,layers,masked] of [[1920,1080,6,true],[3840,2160,8,false]]) {
  const {at,cwd} = packageTrial('motion','Performance',zip)
  copyFileSync('windows/tests/performance-page.js',at('page.js'))
  const input = fixture(width,height,layers,masked)
  writeFileSync(at('input.psd'),input)
  const run = spawnSync(at('PhotoSuper.Smoke.exe'),[],{cwd,windowsHide:true,encoding:'utf8',timeout:240000})
  if (run.error) throw run.error
  assert.equal(run.status,0,run.stderr)
  const timings = JSON.parse(run.stdout)
  const raw = readFileSync(at('result.psd'))
  const doc = openDocument(raw)
  assert.deepEqual([doc.width,doc.height,doc.layers.length],[width,height,layers])
  assert.equal(doc.layers.at(-1).name,'Target')
  assert.equal(!!doc.layers[1].mask,masked)
  assert.notEqual(hash(input),hash(raw))
  assert.equal(hash(readFileSync(at('input.psd'))),hash(input))
  const report = { archiveSha256, width, height, layers, masked, input:hash(input), saved:hash(raw), ...timings }
  writeFileSync(at('report.json'),JSON.stringify(report,null,2)+'\n')
  console.log(width+'×'+height,'·',timings.version,'· ms', {
    move:timings.move.move, brushUp:timings.brush.up, eraseUp:timings.erase.up, save:timings.save,
  },'\n',at('report.json'))
}
