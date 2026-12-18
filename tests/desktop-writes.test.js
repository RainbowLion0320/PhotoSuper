import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { assembledSource } from '../core/large-source.js'

const code = readFileSync(new URL('../mac/bridge.js', import.meta.url), 'utf8')
const size = 768 * 1024

for (const native of [false,true]) {
  test('desktop byte codec round-trips subarrays and a padded final block, native=' + native, async () => {
    const packets = []
    let encoded = 0, decoded = 0, opened
    class Bytes extends Uint8Array {}
    // Exercise both desktop paths even on Node versions with no byte codec.
    Bytes.prototype.toBase64 = native ? function () {
      encoded++
      return Buffer.from(this).toString('base64')
    } : undefined
    Bytes.fromBase64 = native ? text => {
      decoded++
      return new Bytes(Buffer.from(text,'base64'))
    } : undefined
    const source = Bytes.from({ length:size+11 },(_,i) => (73*i+157)&255).subarray(4,-2)
    const window = {
      addEventListener() {},
      async photoSuperOpen(file) { opened = Buffer.from(await file.arrayBuffer()) },
      async photoSuperWinPost(action,data) {
        if (action === 'read') return packets.shift()
        if (action === 'write') packets.push(data.chunk)
        return true
      },
    }
    runInNewContext(code,{ window, Uint8Array:Bytes, Blob, File, btoa, atob })
    const host = window.photoSuperWindows
    await host.save('test.psd',source)
    assert.equal(packets.length,2)
    assert.equal(packets[1],Buffer.from(source.subarray(size)).toString('base64'))
    assert.equal(await host.receive('test.psd','image/vnd.adobe.photoshop',source.length),true)
    assert.deepEqual(opened,Buffer.from(source))
    assert.equal(encoded,native ? 2 : 0)
    assert.equal(decoded,native ? 2 : 0)
    packets.push('AA==','')
    await assert.rejects(host.receive('short.psd','image/vnd.adobe.photoshop',5),/意外结尾/)
  })
}

test('verification reads one dense source page and skips distant 64-bit holes', async () => {
  const spans = []
  const source = {
    size: 8e9,
    read(start, n) {
      spans.push([start, n])
      return Uint8Array.from({ length: n }, (_, i) => (start + i) % 241)
    },
  }
  const parts = []
  for (let i = 0; i < 6000; i++) {
    parts.push({ start: 3 * i, length: 2 }, Uint8Array.of(255))
  }
  parts.push({ start: 2 ** 32 + 7, length: 5 })
  const combined = assembledSource(source, parts)
  const output = await combined.read(1, combined.size - 2)
  assert.deepEqual(spans, [
    [1, 17998],
    [2 ** 32 + 7, 4],
  ])
  for (let x = 1; x < 18000; x++) assert.equal(output[x - 1], x % 3 === 2 ? 255 : x % 241)
  assert.equal(output.at(-1), (2 ** 32 + 10) % 241)
  spans.length = 0
  await combined.read(3, 1)
  assert.deepEqual(spans, [[3, 1]])
})
async function source(win, invoke) {
  let file
  const window = {
    photoSuperWinPost: win ? invoke : null,
    webkit: {
      messageHandlers: { photoSuper: { postMessage: ({ action, ...data }) => invoke(action, data) } },
    },
    photoSuperOpen(s) {
      file = s
      s.retain()
    },
    addEventListener() {},
  }
  runInNewContext(code, { window, Uint8Array, btoa, atob })
  const host = window[win ? 'photoSuperWindows' : 'photoSuperMac']
  assert.ok(await host.receiveLarge('example.psb', 8e9, 'source'))
  return file
}

for (const windows of [true, false]) {
  test(
    (windows ? 'Windows' : 'macOS') +
      ' bridge batches adjacent literal rows, keeps large source ranges on the native side',
    async () => {
      const chunks = [],
        events = [],
        progress = []
      const bytes = Uint8Array.from({ length: size * 2 + 9 }, (_, i) => i % 237)
      const pieces = Array.from({ length: 5000 }, (_, i) => bytes.subarray(i, i + 1))
      const range = { start: 2 ** 32 + 7616, length: 400 }
      const parts = [
        ...pieces,
        range,
        bytes.subarray(0, 500000),
        bytes.subarray(500000, 980000),
        bytes.subarray(980000),
        new Uint8Array(0),
        bytes,
      ]
      const plan = { parts, size: 5400 + 2 * bytes.length }
      const file = await source(windows, async (action, data) => {
        events.push(action)
        if (action === 'write') {
          const bytes = Buffer.from(data.chunk, 'base64')
          assert.ok(bytes.length > 0 && bytes.length <= size)
          chunks.push(bytes)
        }
        if (action === 'regionBatch') {
          assert.equal(data.token, 'source')
          assert.deepEqual(Array.from(data.ops), [-1, 5000, range.start, range.length, -1, size - 5000])
          const packet = Buffer.from(data.chunk, 'base64')
          assert.equal(packet.length, size)
          chunks.push(packet.subarray(0, 5000), Buffer.alloc(range.length, 42), packet.subarray(5000))
        }
        return true
      })
      assert.ok(await file.saveParts('out.psb', plan, null, (v) => progress.push(v)))
      assert.deepEqual(
        Buffer.concat(chunks),
        Buffer.concat([bytes.subarray(0, 5000), Buffer.alloc(400, 42), bytes, bytes]),
      )
      assert.deepEqual(events.slice(0, 4), ['verifySource', 'begin', 'regionBatch', 'write'])
      assert.deepEqual(events.slice(-2), ['verifySource', 'finish'])
      assert.ok(chunks.length <= 8)
      assert.equal(progress.at(-1), 1)
      assert.ok(progress.every((v, i) => !i || v > progress[i - 1]))
      await file.release()
    },
  )
}
test('cancelling a staged native write cannot publish a partial PSD', async () => {
  const controller = new AbortController()
  const log = []
  const file = await source(true, async (action) => {
    log.push(action)
    if (action === 'write') controller.abort()
    return true
  })
  const part = new Uint8Array(size / 2)
  await assert.rejects(
    file.saveParts('cancel.psd', { parts: [part, part, part], size: part.length * 3 }, controller.signal),
    /取消/,
  )
  assert.deepEqual(log, ['verifySource', 'begin', 'write', 'cancel'])
  await file.release()
})
