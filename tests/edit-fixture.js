// A loopback-only, single-image provider for both the Node and packaged
// Windows tests. No production service, credential or user profile is used.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { encodePng, decodePng } from '../core/png-pixels.js'

export function testReply() {
  const bytes = new Uint8Array(1024 * 1024 * 4)
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = (i >>> 14) & 255
    bytes[i + 1] = 194
    bytes[i + 2] = 236
    bytes[i + 3] = 255
  }
  return encodePng({ width: 1024, height: 1024, data: bytes })
}

export async function testService(image = testReply()) {
  const requests = []
  const server = createServer(async (req, res) => {
    try {
      const raw = []
      for await (const part of req) raw.push(part)
      const response = new Response(Buffer.concat(raw), { headers: { 'content-type': req.headers['content-type'] } })
      const data = await response.formData()
      const call = {
        path: req.url, authorized: req.headers.authorization === 'Bearer test-value',
        method: req.method, model: data.get('model'), quality: data.get('quality'),
        prompt: data.get('prompt'), size: data.get('size'), n: data.get('n'),
        format: data.get('output_format'), cookies: !!req.headers.cookie
      }
      for (const key of ['image', 'mask']) {
        const file = data.get(key)
        const p = decodePng(new Uint8Array(await file.arrayBuffer()))
        const a = p.data.filter((v,i) => i % 4 === 3)
        call[key] = {
          mime: file.type, width: p.width, height: p.height,
          opaque: a.includes(255), clear: a.includes(0), binary: a.every(x => x === 0 || x === 255)
        }
      }
      requests.push(call)
      server.emit('parsed', call)
      if (call.model === 'redirect') {
        res.writeHead(307, { location: '/must-not-follow' }).end()
      } else if (call.model === 'denied') {
        res.writeHead(401).end('do not echo response to user')
      } else if (call.model !== 'pending') {
        res.writeHead(200, { 'content-type':'application/json' })
        res.end(JSON.stringify({data:[call.model === 'url' ? {url:'/not-allowed'} : {b64_json:Buffer.from(image).toString('base64')}]}))
      }
    } catch (error) {
      requests.push({ invalid: error.message })
      res.writeHead(400).end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    requests, url:'http://127.0.0.1:' + server.address().port + '/v1/images/edits',
    next: () => once(server, 'parsed'),
    close() { server.closeAllConnections(); server.close() }
  }
}
