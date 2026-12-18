// The only network-capable image operation requires explicit user input.
// Never follow redirects with an Authorization header, include a provider's
// raw error text, accept a download URL, or retry an ambiguous paid call.
import { check } from './surface.js'
export const openAIEditUrl = 'https://api.openai.com/v1/images/edits'
export const editModel = 'gpt-image-2.6-flare'
export const imageQualities = ['low', 'medium', 'high']
export const maxReply = 24 * 1024 * 1024

export function editEndpoint(value) {
  let url
  try { url = new URL(value) } catch { throw Error('请填写完整的图像编辑接口地址') }
  check(value.length <= 512 && !url.username && !url.password && !url.search && !url.hash &&
    !/[\\?#@\s]/.test(value) && !url.pathname.includes('%') &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))),
    '仅允许 HTTPS 或本机服务，地址中请勿包含密钥、参数或锚点')
  let path = url.pathname.replace(/\/+$/, '')
  if (!path) path = '/v1'
  if (!path.endsWith('/images/edits')) path += '/images/edits'
  url.pathname = path
  return url.href
}

export function editOptions({endpoint, model, prompt, quality='low'}) {
  const url = editEndpoint(endpoint)
  check(typeof model === 'string' && /^[a-zA-Z0-9._:/-]{1,120}$/.test(model), '请填写有效的模型名称')
  check(typeof prompt === 'string' && prompt.trim().length > 0 && prompt.length <= 4000 &&
    !prompt.includes('\0'), '请用 1 至 4000 个字符描述想要的画面')
  check(imageQualities.includes(quality), '不支持此画质')
  return {endpoint:url, model, prompt:prompt.trim(), quality}
}

export function httpEditIssue(status) {
  if ([401,403].includes(status)) return '服务拒绝访问，请检查密钥和模型权限'
  if (status === 429) return '服务额度不足或请求过多，请检查用量'
  if (status === 400 || status === 422) return '服务没有接受请求，请检查描述、模型和蒙版支持'
  if (status === 404) return '没有找到图像编辑接口或模型'
  return '服务未能完成重绘（HTTP ' + status + '），请先核对服务用量'
}

export function readEditReply(text) {
  let result
  try { result = JSON.parse(text) } catch { throw Error('服务没有返回有效的图像数据') }
  const raw = result?.data?.[0]?.b64_json
  check(result?.data?.length === 1 && typeof raw === 'string' && raw.length && raw.length <= maxReply,
    '需要返回一张 base64 PNG 图片，不接受下载链接')
  try {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(raw)
    const str = atob(raw), bytes = new Uint8Array(str.length)
    for(let i=0; i<bytes.length; i++) bytes[i] = str.charCodeAt(i)
    return bytes
  } catch { throw Error('图片数据不完整，请先核对服务记录') }
}

export async function requestEdit(packet, options, key, signal) {
  const {endpoint, model, prompt, quality} = editOptions(options)
  check((!!key || endpoint.startsWith('http:')) && (!key || /^[!-~]{1,2048}$/.test(key)),
    '请先配置所选服务的 API 密钥')
  const body = new FormData()
  for (const [k,v] of Object.entries({model,prompt,quality,size:'1024x1024',n:'1',output_format:'png'}))
    body.append(k,v)
  for (const k of ['image','mask']) body.append(k, new Blob([packet[k]],{type:'image/png'}), k+'.png')
  const deadline = AbortSignal.timeout(180000)
  const abort = signal ? AbortSignal.any([signal,deadline]) : deadline
  let response
  try {
    response = await fetch(endpoint, {method:'POST',body,signal:abort,redirect:'error',credentials:'omit',
      referrerPolicy:'no-referrer',cache:'no-store',headers:key ? {Authorization:'Bearer '+key} : {}})
  } catch {
    if (signal?.aborted) throw Error('已停止等待，服务可能仍在生成，请先核对用量')
    throw Error('未收到图像服务回复，已停止且未自动重试，请核对服务记录后再试')
  }
  if (!response.ok) {
    await response.body?.cancel().catch(()=>{})
    throw Error(httpEditIssue(response.status))
  }
  const reader = response.body?.getReader()
  check(reader, '服务没有返回图片')
  const decoder = new TextDecoder()
  let size = 0, text = ''
  try {
    while(true) {
      const {done,value} = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxReply) { await reader.cancel(); throw Error() }
      text += decoder.decode(value, {stream:true})
    }
  } catch { throw Error('服务返回的图片不完整或过大，请核对服务记录') }
  return readEditReply(text+decoder.decode())
}
