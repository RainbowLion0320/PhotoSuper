import { zipSync, strToU8 } from 'fflate'
import { extname } from 'node:path'
import { segmentation } from './subject.js'
import { fail, sha256 } from './files.js'
import { saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { encodePng } from '../core/png-pixels.js'
import { coverageBytes, describeSelection } from '../core/selection-mask.js'
import { applyEdit, editOverlay, editPacket, eraseLocally, inpaintPlan, readEditPng, selectForEdit, verifyEdit } from '../core/inpaint.js'
import { editModel, editOptions, openAIEditUrl, requestEdit } from '../core/edit-service.js'

// Network credentials/hosts are exclusively server-owner settings. MCP
// clients cannot configure them, even when editing an untrusted workspace.
const used = new Set()
const invalid = message => fail('INVALID_ARGUMENT', message)
function service(p) {
  const custom = p.provider === 'compatible'
  const endpoint = custom ? process.env.PHOTOSUPER_EDIT_URL : openAIEditUrl
  const model = custom ? process.env.PHOTOSUPER_EDIT_MODEL : editModel
  if (!endpoint || !model) invalid('Configure PHOTOSUPER_EDIT_URL and PHOTOSUPER_EDIT_MODEL first.')
  const options = editOptions({endpoint, model, prompt:p.prompt, quality:p.quality})
  const key = custom ? process.env.PHOTOSUPER_EDIT_KEY : process.env.OPENAI_API_KEY
  return {options,key}
}
export async function inpaint(workspace, p, {doc, inputSha256}) {
  const provider = p.provider || 'local'
  const local = provider === 'local', remote = provider === 'openai' || provider === 'compatible'
  if ([!!p.output,!!p.dryRun,!!p.packet].filter(Boolean).length !== 1)
    invalid('Choose dryRun, a new packet ZIP or a new output PSD/PSB.')
  if (!!p.region === !!p.ops || (p.smart && !p.region)) invalid('Use region [x,y,width,height] with optional smart, or select ops.')
  if (local && p.packet) invalid('Choose provider file, openai or compatible to export an edit packet.')
  if (p.image && provider !== 'file') invalid('Use provider file with a local result PNG.')
  if (!remote && (p.prompt || p.quality)) invalid('A prompt and quality are only used for openai or compatible.')
  if (provider === 'file' && p.output && !p.image) invalid('Choose the returned PNG with image.')
  if (remote && p.output && workspace.root && process.env.PHOTOSUPER_ALLOW_IMAGE_EDITS !== '1')
    fail('SERVICE_DISABLED', 'Remote editing is disabled for this MCP server. Use a local operation or export a patch.')
  const api = remote ? service(p) : null
  const [x,y,width,height] = p.region || []
  if (p.region && (x+width>doc.width || y+height>doc.height)) invalid('The requested region exceeds the canvas.')
  const steps = p.ops || [{ op:'select', x,y,width,height,
    ...(p.smart ? {kind:'object', merged:true, engine:'photocraft'} : {kind:'rectangle'}) }]
  const selection = await selectForEdit(doc, steps, segmentation)
  const plan = inpaintPlan(doc, selection, {local,feather:p.feather,context:p.context})
  const crop = plan.region
  const meta = {
    inputSha256,provider,selection:describeSelection(plan.selection),crop,fit:plan.fit,
    width:plan.width,height:plan.height,coveredPixels:plan.count,protectedPixels:plan.outside,
    transparentBackground:plan.transparent,maskSha256:sha256(coverageBytes(plan.selection,crop)),
    imageSha256:sha256(plan.rgba),editMaskSha256:sha256(plan.cut),
    ...(api ? {endpoint:api.options.endpoint,model:api.options.model,quality:api.options.quality,
      promptSha256:sha256(api.options.prompt),count:1} : {}),
  }
  const planId = sha256(JSON.stringify(meta))
  const result = {...meta,plan:planId,sent:false}
  if (p.plan && p.plan !== planId) fail('STALE_PLAN','Input, mask or request changed. Run a new preview.')
  const preview = () => Buffer.from(encodePng(editOverlay(plan)))
  if (p.dryRun) return {result, ...(workspace.root ? {preview:preview()} : {})}
  if (p.packet) {
    const {image,mask} = editPacket(plan)
    const zip = zipSync({'image.png':image,'mask.png':mask,'selection.png':preview(),
      'plan.json':strToU8(JSON.stringify(result,null,2))},{level:0})
    return {result:{...result,...workspace.write(p.packet,['.zip'],zip)}}
  }
  if (remote && !p.plan) fail('PREVIEW_REQUIRED','Use dryRun and review the crop, provider, cost and prompt before passing plan.')
  if (remote && used.has(planId)) fail('ALREADY_SENT','This request was already sent in this session. Check the previous result and usage.')
  const psb = extname(p.output).toLowerCase()==='.psb'
  const checkSource = () => {
    const bytes = workspace.read(p.input,[extname(p.input).toLowerCase()])
    if (sha256(bytes) !== inputSha256) fail('STALE_INPUT','The original has changed. No output written.')
  }
  // Reserve the path before any paid operation. On cancellation or failure
  // Workspace discards only the empty/partial output that it created.
  const saved = await workspace.writeChunks(p.output,['.psd','.psb'],async write => {
    let patch
    if (local) patch = await eraseLocally(plan, segmentation)
    else if (api) {
      const {options,key} = api
      if (!key && !options.endpoint.startsWith('http:')) invalid('Configure the selected provider key outside PhotoSuper.')
      const packet = editPacket(plan)
      checkSource()
      used.add(planId)
      if (used.size > 256) used.delete(used.values().next().value)
      patch = readEditPng(await requestEdit(packet, options, key), plan)
    } else patch = readEditPng(workspace.read(p.image, ['.png'],16*1024*1024),plan)
    const edit = applyEdit(plan,patch,provider === 'file' ? '局部重绘' : undefined)
    const bytes = saveDocument(edit.doc,{psb})
    const reopened = verifySaved(edit.doc,bytes)
    const audit = verifyEdit(plan,reopened)
    checkSource()
    write(bytes)
    return { bytes:bytes.byteLength,...audit,layers:reopened.layers.length,layerId:reopened.layers.at(-1).id,
      name:reopened.layers.at(-1).name,mask:true,verified:true,sent:remote }
  })
  return {result:{...result,...saved}}
}
