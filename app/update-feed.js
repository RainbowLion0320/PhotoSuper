import project from '../package.json' with { type: 'json' }
import key from './update-key.json' with { type: 'json' }

export const currentVersion = project.version
export const releases = 'https://github.com/RainbowLion0320/PhotoSuper/releases/'
const api = 'https://api.github.com/repos/RainbowLion0320/PhotoSuper/releases/latest'
const untrusted = '无法验证新版信息。已停止更新，请稍后重试。'

function parts(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,4})$/.test(value))
    throw Error(untrusted)
  return value.split('.').map(Number)
}
export function isNewer(version, current) {
  const a = parts(version), b = parts(current)
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}
const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

// GitHub's public release body includes the same signed envelope as the
// companion JSON asset. Never render release Markdown, HTML or supplied URLs.
export async function readRelease(data, publicKey = key) {
  try {
    if (data.draft !== false || data.prerelease !== false || typeof data.body !== 'string' ||
        data.body.length > 131072) throw Error()
    const match = /<!-- photosuper-update:([A-Za-z0-9+/=]+)\.([A-Za-z0-9+/=]+) -->/.exec(data.body)
    const content = decode(match[1]), signature = decode(match[2])
    if (content.length > 16384 || signature.length !== 384) throw Error()
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
    const verifier = await crypto.subtle.importKey('jwk', publicKey, algorithm, false, ['verify'])
    if (!await crypto.subtle.verify(algorithm, verifier, signature, content)) throw Error()
    const { version, product, notes, schema, html } = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content))
    if (schema !== 1 || product !== 'PhotoSuper' || data.tag_name !== 'v' + version ||
        !Array.isArray(notes) || !notes.length || notes.length > 8 ||
        notes.some(note => typeof note !== 'string' || !note.trim() || note.length > 180) ||
        !Number.isSafeInteger(html.size) || html.size < 1 || html.size > 536870912 ||
        !/^[a-f0-9]{64}$/.test(html.sha256)) throw Error()
    return { current: currentVersion, version, notes, size: html.size, available: isNewer(version, currentVersion) }
  } catch {
    throw Error(untrusted)
  }
}

export async function checkRelease(signal) {
  let data
  try {
    const response = await fetch(api, {
      signal, cache: 'no-store', referrerPolicy: 'no-referrer', credentials: 'omit', redirect: 'error',
    })
    if (!response.ok || Number(response.headers.get('content-length')) > 131072) throw Error()
    const raw = await response.text()
    if (raw.length > 131072) throw Error()
    data = JSON.parse(raw)
  } catch {
    throw Error('无法连接 GitHub。请检查网络，稍后重试。')
  }
  return readRelease(data)
}
