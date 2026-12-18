// Runs inside the isolated Windows smoke-test WebView. All network test
// targets are provided by the Node loopback fixture.
window.editStatus = 'starting'
;(async () => {
  const $ = s => document.querySelector(s)
  const btn = k => $('[data-ip="' + k + '"]')
  const click = k => {
    if (!btn(k) || btn(k).disabled) throw Error('Disabled button ' + k)
    btn(k).click()
  }
  const pause = ms => new Promise(resolve => setTimeout(resolve,ms))
  async function until(check, step) {
    const start = performance.now()
    while(!check()) {
      if(performance.now()-start>16000) throw Error(step + ' ' + ($('.ip-error')?.textContent || ''))
      await pause(20)
    }
  }
  const settled = () => !btn('go').hidden && !btn('go').disabled
  const result = () => !$('.ip-result').hidden && settled()
  const set = (id,value) => {
    const input = $('#ip-'+id)
    input.value = value
    input.dispatchEvent(new Event('input',{bubbles:true}))
  }
  const open = async () => {
    $('#rows .layer .name').click()
    photoSuperCommand('inpaint')
    await until(()=>btn('go')?.textContent.includes('预览消除'), 'load')
    click('layer')
    await until(settled,'layer mask')
  }
  const compatible = async () => {
    click('ai')
    const select = $('#ip-provider')
    select.value = 'compatible'
    if (select.value!=='compatible') throw Error('Host capability absent')
    await select.onchange()
    set('prompt','薄荷绿玻璃，保留光影')
  }

  await open()
  click('go')
  await until(result,'PatchMatch')
  click('go')
  await until(()=>!$('.ip') && document.querySelectorAll('#rows .layer').length===3,'commit local')
  photoSuperCommand('undo')
  await until(()=>document.querySelectorAll('#rows .layer').length===2,'undo')
  await open()
  await compatible()
  set('endpoint', window.editUrl)
  set('model','demo')
  set('key','test-value')
  $('#ip-remember').checked = true
  click('packet')
  if ($('.ip-mode-label').textContent!=='发送图片') throw Error('Disclosure')
  click('packet')
  click('go')
  click('minimize')
  await until(()=>$('.ip-minimized')?.textContent.includes('查看结果'), 'background response')
  $('.ip-minimized').click()
  await until(result,'restored response')
  click('split')
  const slider = $('.ip-divider')
  if (slider.hidden) throw Error('Split view')
  const position = Number(slider.getAttribute('aria-valuenow'))
  slider.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))
  if (Number(slider.getAttribute('aria-valuenow'))<=position) throw Error('Split view keyboard')
  click('after')
  if (!slider.hidden) throw Error('Result view')
  if ($('#ip-key').value) throw Error('Key not cleared')
  const settings = await photoSuperWindows.inpaint('settings',{provider:'compatible'})
  if (!settings.hasKey || settings.endpoint!==window.editUrl || Object.keys(settings).sort().join()!=='endpoint,hasKey,model')
    throw Error('Profile read')
  window.editStatus = 'profile'
  await until(()=>window.checkedProfile, 'encrypted profile')
  click('close')
  await open()
  await compatible()
  if (!$('#ip-remember').checked || $('#ip-key').value || $('#ip-model').value!=='demo')
    throw Error('Remembered service')
  click('settings')
  for (const model of ['redirect','denied']) {
    set('model',model)
    $('#ip-remember').checked = false
    click('go')
    await until(()=>settled() && !$('.ip-error').hidden,model)
    if ($('.ip-error').textContent.includes('do not echo')) throw Error('Untrusted error text')
  }
  set('model','pending')
  click('go')
  window.editStatus = 'pending'
  await until(()=>window.receivedPending,'cancellation request')
  click('cancel')
  await until(settled,'cancel')
  set('model','demo')
  click('go')
  await until(result,'reused credential')
  click('revise')
  click('all')
  click('go')
  await until(result,'mask revision')
  click('go')
  await until(()=>!$('.ip') && document.querySelectorAll('#rows .layer').length===3,'commit remote')
  await open()
  await compatible()
  click('settings')
  click('forget')
  await until(()=>btn('forget').hidden && !$('#ip-remember').checked,'forget profile')
  click('close')
  window.editStatus='passed'
})().catch(error=>{window.editStatus='error '+error.message})
void 0
