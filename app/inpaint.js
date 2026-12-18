import { zipSync } from 'fflate'
import { check } from '../core/surface.js'
import { editModel, editEndpoint, openAIEditUrl } from '../core/edit-service.js'
import { calculateSelection } from '../core/selection.js'
import { craftSelection } from '../core/photocraft.js'
import { checkInpaintDocument, editSource, editSelection, insideSelection, inpaintPlan,
  inpaintRegion, editPacket, eraseLocally, readEditPng, applyEdit } from '../core/inpaint.js'
import { selectionTask } from './subject-provider.js'
import { icon } from './icons.js'
import { toast } from './ui.js'
import { nativeEditing, settings, forget, generate } from './edit-service.js'
import { panelMarkup } from './inpaint-layout.js'
import { inpaintView } from './inpaint-view.js'

let activePanel
const tick = () => new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)))
const button = id => '[data-ip="'+id+'"]'
const fmt = n => n.toLocaleString('zh-CN')
const tools = ['smart','rect','add','subtract','pan']

export async function inpaintPanel(host) {
  if (activePanel) return activePanel.restore()
  const {tab,active,tabs} = host, doc = tab.doc
  checkInpaintDocument(doc)
  const dialog = document.createElement('dialog')
  dialog.className = 'ip'
  dialog.setAttribute('aria-labelledby','ip-title')
  dialog.innerHTML = panelMarkup(tab.name,!!tab.selection)
  const $ = selector => dialog.querySelector(selector), b = key => $(button(key))
  const on = (id,fn) => {if(b(id)) b(id).onclick = () => safe(fn)}
  const toggle = (key,pressed) => b(key).setAttribute('aria-pressed',String(!!pressed))
  const show = (selector, visible) => {$(selector).hidden = !visible}
  const prompt = $('#ip-prompt'), key = $('#ip-key'), service = $('#ip-provider')
  const feather=$('#ip-feather'), tip=$('.ip-tip'), trigger=b('go'), warning=$('.ip-error')
  const context = $('#ip-context')
  const margin = () => local || !context.value ? undefined : Number(context.value)
  const minimized = document.createElement('button')
  minimized.className='ip-minimized'
  const fresh = () => tabs.includes(tab) && tab.doc===doc
  let source, view, selection=tab.selection, generation, preview, result, saved
  let local=true, provider=service.value, tool='smart', mode='edit', sending=false, busy, closed=false
  let request=0, history=[], previewTime=0, softened, split=false
  function error(e) {
    if (closed) return
    warning.hidden=!e
    warning.textContent=e?.message || e || ''
  }
  async function safe(fn) {
    error(null)
    try { await fn() } catch(e) {error(e)}
  }
  function originalDocument() {
    check(fresh(), '原文档已关闭或修改。请恢复到生成前的状态，或关闭后重新预览。')
  }
  function refreshBackground() {
    minimized.textContent = busy ? '局部重绘 · 处理中…' : preview ? '局部重绘 · 查看结果' : '局部重绘 · 返回'
  }
  function restore(){
    if(dialog.open) return
    if(document.querySelector('dialog[open]'))return toast('请先完成当前对话框')
    minimized.remove()
    if (fresh() && host.current()!==tab) host.activate(tab)
    dialog.showModal()
    if (!fresh()) error('原文档已关闭或更改，不能直接写入。请恢复到之前的状态。')
    refresh()
  }
  function background(){
    if(!busy)return
    dialog.close()
    refreshBackground()
    document.body.append(minimized)
  }
  function close(){
    if(closed)return
    closed=true
    cancelAnimationFrame(previewTime)
    request++
    const paid=busy?.paid
    busy?.cancel()
    view?.close()
    key.value=''
    prompt.value=''
    minimized.remove()
    dialog.close()
    dialog.remove()
    activePanel=null
    if(paid)toast('已停止等待，服务可能仍在生成，请先核对用量。')
  }
  async function run(text,fn,paid=false){
    if(busy || closed)return
    const task=selectionTask(), controller=new AbortController()
    const job=busy={paid,cancel(){task.cancel();controller.abort()}}
    $('.ip-progress span').textContent=text
    refresh()
    try {
      await tick()
      if (!task.obsolete)await fn(task,controller.signal)
    } catch(e) {
      if(!closed&&!task.obsolete)error(e)
    } finally {
      if(busy===job){
        busy=null
        refresh()
        refreshBackground()
        if (!dialog.open && !closed && !tabs.includes(tab)) close()
      }
    }
  }
  function scope(){
    if(!selection)return null
    const radius = mode==='revise'?0:Number(feather.value)
    if (softened?.selection!==selection || softened.radius!==radius)
      softened = {selection,radius,visible:editSelection(doc,selection,radius)}
    return softened.visible
  }
  function refresh(){
    if (closed || !view) return
    const edit=mode==='edit', review=mode==='review', revise=mode==='revise'
    const manual=!local && provider==='file', brush=['add','subtract'].includes(tool)
    const canDraw=!review && !sending && !busy
    show('.ip-select-tools',!review)
    show('.ip-review-tools',review)
    show('.ip-right-label',review && split)
    toggle('split',split);toggle('after',!split)
    $('.ip-scroll').inert=!!busy
    toggle('local',local);toggle('ai',!local)
    show('.ip-tabs',edit)
    show('.ip-edit',edit);show('.ip-result',review);show('.ip-revise',revise)
    show('.ip-remote',!local)
    show('.ip-manual',manual);show('.ip-generate',!manual)
    b('settings').hidden=manual
    show('.ip-custom',provider==='compatible')
    show('.ip-settings',!manual && b('settings').getAttribute('aria-pressed')==='true')
    $('.ip-desc').textContent=local?'圈住想移除的内容，自动用周围的纹理补上。':'只重绘绿色范围，白色虚线框内的背景用作参考。'
    $('.ip-count').textContent=selection ? selection.width+' × '+selection.height+' px' : '尚未选择'
    $('.ip-range output').textContent=feather.value+' px'
    for (const name of tools) {
      toggle(name,name===tool && canDraw)
      b(name).disabled = !canDraw || (revise && ['rect','smart'].includes(name))
    }
    b('undo').disabled=!history.length || !canDraw
    b('layer').disabled = !active?.canvas || sending
    b('identify').disabled= !selection || sending
    b('packet').disabled= !selection
    b('export').disabled= !selection
    b('packet').querySelector('span').textContent=sending?'返回选区':manual?'查看导出图片':'查看发送图片'
    b('layer').title=selection?'选区与当前图层轮廓取交集':'按当前图层的透明度选取'
    if(b('restore')) b('restore').disabled=sending
    if(b('forget')) b('forget').hidden=!saved
    show('.ip-brush',canDraw && brush)
    show('.ip-legend',!review && !sending && !brush)
    b('compare').hidden=sending
    tip.hidden=!!selection || !!busy || review || sending
    tip.textContent=tool==='smart'?'点选对象，或拖框让它自动贴合边缘':
      brush?'在画面上涂抹，标出要修改的范围':'拖动鼠标框选重绘范围'
    view.tool(tool)
    view.lock(!!busy || review || sending)
    let shown = selection
    let crop
    try {
      if (edit && selection) {
        shown = scope()
        if (!local) crop = inpaintRegion(doc,shown,false,margin())
      }
    }
    catch (e) { error(e);shown=null }
    view.set(selection,crop,shown)
    show('.ip-progress',!!busy)
    show('.ip-busy',!!busy)
    trigger.hidden=!!busy
    trigger.disabled= !shown || !!busy || !fresh()
    const label = $('.ip-mode-label')
    label.hidden=!(review||sending||revise)
    label.textContent=review?(split?'原图':'重绘后'):sending?(manual?'导出图片':'发送图片'):'修改蒙版'
    const caption=review?'应用为新图层':revise?'预览调整':local?'预览消除效果':manual?'导入结果 PNG':'生成 1 张'
    trigger.innerHTML=icon(review?'Layers':manual?'ImagePlus':local?'Eraser':'Sparkles',16)+caption
    $('.ip-summary span').textContent=review?'保留原图层，支持一次撤销':
      revise?'仅在本机调整，不重新生成':
      local?'本机处理，无需联网或密钥':manual?'手动交换文件，不会自动上传':
      provider==='openai'?'OpenAI 将收到裁切图、蒙版和描述，按量计费。':
      '发送到 '+providerLabel()+'，费用以服务商为准。'
    if (!local && !manual && b('forget')) {
      const valid=saved?.hasKey && saved.endpoint===endpointOrNull()
      key.placeholder=valid?'已在本机保存，留空继续使用':'粘贴此服务的密钥'
    }
    refreshBackground()
  }
  function change(s,undo=true) {
    if(mode==='revise' && s)s=insideSelection(doc,generation.selection,s)
    if(undo) {
      history.push(selection)
      let total=0
      for(let i=history.length-1;i>=0;i--){
        total+=history[i]?.mask?.byteLength||0
        if(total>48*1024*1024||history.length-i>32){history.splice(0,i+1);break}
      }
    }
    selection=s
    error(null)
    refresh()
  }
  function identify(rect,limit){
    return run('正在识别对象…',async task=>{
      const found=await craftSelection(doc,source,rect,task)
      if(!task.obsolete)change(insideSelection(doc,limit,found))
    })
  }
  function providerLabel() {
    try{return new URL(endpointOrNull()).host || '指定的图像服务'}catch{return '指定的图像服务'}
  }
  function endpointOrNull() {
    try{return provider==='openai'?openAIEditUrl:editEndpoint($('#ip-endpoint').value.trim())}
    catch{return null}
  }
  function hidePacket(){
    if(sending){sending=false;view.packet(null)}
  }
  function getPlan() {
    originalDocument()
    return inpaintPlan(doc,selection,{source,local,feather:Number(feather.value),context:margin()})
  }
  async function loadProfile(){
    const id=++request
    saved=null
    key.value=''
    $('#ip-endpoint').value=''
    $('#ip-model').value=''
    toggle('settings',true)
    refresh()
    if(provider==='file'||!nativeEditing)return
    const profile=await settings(provider)
    if(id!==request||closed)return
    if(profile){
      saved=profile
      $('#ip-endpoint').value=profile.endpoint
      $('#ip-model').value=profile.model
      toggle('settings',false)
    }
    $('#ip-remember').checked=!!profile
    refresh()
  }
  function review(plan,image){
    const edit=applyEdit(plan,image,provider==='file'&&!plan.local?'局部重绘':undefined)
    const canvas=editSource(edit.doc)
    result=image
    preview=edit
    split=false
    view.preview(canvas)
    mode='review'
    const info=$('.ip-metrics').querySelectorAll('b')
    info[0].textContent=edit.doc.layers.at(-1).name
    info[1].textContent=fmt(plan.outside)
    $('.ip-scroll').scrollTop=0
    refresh()
  }
  async function process(file){
    originalDocument()
    if (mode==='review') {
      check(host.current()===tab && preview.source===tab.doc,'请返回原文档并重新预览')
      host.apply(preview.steps,preview.doc.layers.at(-1).name,undefined,preview)
      close()
      toast('已新增带蒙版的图层，原图层已保留。')
      return
    }
    if(mode==='revise'){
      const updated=scope()
      const mask=updated?.mask
      const area=mask?mask.reduce((n,v)=>n+Number(v>0),0):updated.width*updated.height
      return review({...generation,selection:updated,count:area,outside:doc.width*doc.height-area},result)
    }
    const manual=!local && provider==='file'
    if(manual&&!file) { $('.ip-manual input').click();return }
    const remote=!local && !manual
    const endpoint=endpointOrNull()
    const auth={provider,key:key.value.trim(),saved:!!saved?.hasKey && saved.endpoint===endpoint,
      remember:!!$('#ip-remember')?.checked}
    const options={endpoint,model:provider==='openai'?editModel:$('#ip-model').value.trim(),
      prompt:prompt.value.trim(),quality:$('.ip-quality select').value}
    if(remote) {
      if(!endpoint || (!auth.key && !auth.saved && !endpoint.startsWith('http:')) || !options.model){
        toggle('settings',true);refresh()
        const field = !endpoint?$('#ip-endpoint'):!options.model?$('#ip-model'):key
        field.focus()
        throw Error('请先填写服务地址、模型和相应密钥')
      }
      if(!options.prompt){prompt.focus();throw Error('请先描述想要的画面')}
    }
    hidePacket()
    await run(local?'正在本机消除…':manual?'正在检查图片…':'正在生成，可转到后台…',async (task,signal)=>{
      const plan=getPlan()
      if(file)check(file.size<=16*1024*1024,'结果图片不能超过 16 MB')
      const image=local ? await eraseLocally(plan,task) : manual ?
        readEditPng(new Uint8Array(await file.arrayBuffer()),plan) : await generate(plan,options,auth,signal)
      if (signal.aborted || closed) return
      if(remote && auth.remember) {
        saved={hasKey:!!auth.key||auth.saved,endpoint,model:options.model}
        key.value=''
        toggle('settings',false)
      }
      generation=plan
      review(plan,image)
      if(!fresh()) error('原文档已修改，未自动写入。请先恢复到生成前的状态。')
    },remote)
  }
  async function exportPacket(){
    const plan=getPlan()
    const {image,mask}=editPacket(plan)
    const bytes=zipSync({'image.png':image,'mask.png':mask},{level:0})
    await host.download('PhotoSuper-重绘素材.zip',bytes,'application/zip')
  }
  function bind(){
    for(const name of tools) on(name,()=>{tool=name;refresh()})
    on('close',close)
    on('undo',()=>{if(history.length)change(history.pop(),false)})
    on('fit',()=>view.reset());on('fitIcon',()=>view.reset())
    on('larger',()=>view.zoom(1.25));on('smaller',()=>view.zoom(.8))
    const compare=b('compare')
    for(const name of ['after','split'])on(name,()=>{
      split=name==='split'
      view.split(split)
      refresh()
    })
    const showBefore=flag=>{
      view.compare(flag)
      if(mode==='review'){
        $('.ip-mode-label').textContent=flag||split?'原图':'重绘后'
        show('.ip-right-label',!flag && split)
      }
    }
    compare.onpointerdown=e=>{compare.setPointerCapture(e.pointerId);showBefore(true)}
    compare.onlostpointercapture=compare.onpointerup=()=>showBefore(false)
    compare.onkeydown=e=>{if(e.key===' '||e.key==='Enter')showBefore(true)}
    compare.onkeyup=compare.onblur=()=>showBefore(false)
    const brush=$('.ip-brush input')
    brush.oninput=()=>{$('.ip-brush output').textContent=brush.value+' px';view.brush(Number(brush.value))}
    feather.oninput=()=>{
      $('.ip-range output').textContent=feather.value+' px'
      hidePacket()
      cancelAnimationFrame(previewTime)
      previewTime=requestAnimationFrame(()=>safe(refresh))
    }
    on('restore',()=>change(doc.selection))
    on('layer',()=>change(insideSelection(doc,selection,calculateSelection(doc,{kind:'transparency'},active))))
    on('identify',()=>identify(selection,selection))
    on('local',()=>{local=true;hidePacket();refresh()})
    on('ai',()=>{local=false;refresh()})
    on('settings',()=>{toggle('settings',b('settings').getAttribute('aria-pressed')!=='true');refresh()})
    on('forget',async()=>{await forget(provider);await loadProfile()})
    context.oninput=()=>{hidePacket();error(null);refresh()}
    $('#ip-endpoint').oninput=()=>{key.value='';refresh()}
    service.onchange=()=>safe(async()=>{hidePacket();provider=service.value;await loadProfile()})
    on('packet',()=>{
      if(sending) hidePacket()
      else { view.packet(getPlan()); sending=true }
      refresh()
    })
    on('export',exportPacket)
    const upload=$('.ip-manual input')
    upload.onchange=()=>{const file=upload.files[0];upload.value='';if(file)safe(()=>process(file))}
    on('go',()=>process())
    on('cancel',()=>{
      const job=busy
      job?.cancel()
      error(job?.paid?'已停止等待。服务可能仍在生成，请先核对用量。':'已停止处理，原稿未修改。')
    })
    on('minimize',background)
    on('back',()=>{
      mode='edit';tool='smart';history=[];selection=generation.selection
      generation=preview=result=null
      feather.value='0'
      view.preview(null);refresh()
    })
    on('revise',()=>{
      mode='revise';tool='subtract';history=[]
      selection=preview.steps[0].coverage
      view.preview(null);refresh()
    })
    on('all',()=>change(generation.selection))
    dialog.oncancel=e=>{e.preventDefault();close()}
    dialog.onkeydown=e=>{
      if(e.target.matches('input,select,textarea') || e.isComposing)return
      if(e.code==='Space' && !e.target.closest('button')){e.preventDefault();view.pan(true)}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();b('undo').click()}
    }
    dialog.onkeyup=e=>{if(e.code==='Space')view.pan(false)}
    minimized.onclick=restore
  }
  activePanel={restore}
  document.body.append(dialog)
  dialog.showModal()
  b('close').onclick=close
  dialog.oncancel=e=>{e.preventDefault();close()}
  trigger.disabled=true
  trigger.textContent='准备画面…'
  try {
    await tick()
    if(closed)return
    source=editSource(doc)
    view=inpaintView($('canvas'),source,{
      change,identify,error,zoom:percent=>{b('fit').textContent=percent+'%'},
    })
    bind()
    refresh()
    await safe(loadProfile)
    if(!closed)$('canvas').focus()
  } catch(e){close();throw e}
}
