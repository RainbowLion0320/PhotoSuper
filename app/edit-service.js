import { check } from '../core/surface.js'
import { editOptions, httpEditIssue, openAIEditUrl, readEditReply, requestEdit, maxReply } from '../core/edit-service.js'
import { editPacket, readEditPng } from '../core/inpaint.js'

const host = globalThis.photoSuperWindows?.inpaint
export const nativeEditing = !!host
export const settings = async provider => host?.('settings', {provider})
export const forget = async provider => host?.('forget', {provider})

function base64(bytes) {
  if (bytes.toBase64) return bytes.toBase64()
  let s = ''
  for (let i=0; i<bytes.length; i+=0x4000)
    s += String.fromCharCode(...bytes.subarray(i,i+0x4000))
  return btoa(s)
}

async function desktopEdit(packet, options, auth, signal) {
  const job = crypto.randomUUID()
  const send = (step, fields = {}) => {
    signal.throwIfAborted()
    return host(step,{...fields,job})
  }
  const cancel = () => host('cancel',{job}).catch(()=>{})
  signal.addEventListener('abort',cancel,{once:true})
  try {
    await send('begin')
    const size = 384*1024
    for (const part of ['image','mask']) {
      const bytes = packet[part]
      for (let p=0; p<bytes.length; p+=size)
        await send('append',{part,data:base64(bytes.subarray(p,p+size))})
    }
    const {status,length} = await send('generate',{...options,...auth})
    check(status === 200,httpEditIssue(status))
    check(length > 0 && length <= maxReply, '服务回复异常，请先检查用量')
    const parts = []
    for(let offset=0; offset<length;) {
      const part = await send('read',{offset})
      check(typeof part === 'string' && part.length && offset+part.length <= length,'服务回复不完整')
      parts.push(part)
      offset+=part.length
    }
    return readEditReply(parts.join(''))
  } finally {
    signal.removeEventListener('abort',cancel)
    await cancel()
  }
}

export async function generate(plan, params, auth, signal) {
  const options = editOptions(params)
  check(auth.provider === 'compatible' ? nativeEditing : options.endpoint === openAIEditUrl,
    '请选择正确的图像服务')
  const packet = editPacket(plan)
  signal.throwIfAborted()
  const png = host
    ? await desktopEdit(packet,options,auth,signal)
    : await requestEdit(packet,options,auth.key,signal)
  signal.throwIfAborted()
  return readEditPng(png,plan)
}
