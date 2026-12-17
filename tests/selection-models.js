// Reproducible ONNX Runtime comparisons. Only synthetic tensors leave JS.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { selectionNetwork } from '../core/selection-net.js'

const dir = process.argv[2] || 'output/selection-models'
mkdirSync(dir, { recursive: true })
const module = new WebAssembly.Module(readFileSync('assets/selection-kernels.wasm'))
assert.deepEqual(WebAssembly.Module.imports(module), [])
const manifest = []
for (const [name, width, height] of [
  ['people', 192, 192],
  ['subject', 320, 320],
  ['face', 640, 640],
  ['objects', 416, 416],
  ['portrait', 512, 512],
  ['portrait', 768, 384],
  ['portrait', 384, 640],
]) {
  const key = name + '-' + width + '-' + height
  const network = selectionNetwork(module, readFileSync('assets/' + name + '-model.bin'), name, {
    width,
    height,
  })
  const { input } = network
  function save(id, values) {
    writeFileSync(
      join(dir, key + '-' + id + '.f32'),
      new Uint8Array(values.buffer, values.byteOffset, values.byteLength),
    )
  }
  let seed = 4171
  for (let i = 0; i < input.length; i += 4) {
    for (let j = 0; j < 3; j++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      const a = seed / 4294967296
      input[i + j] = name === 'face' ? a * 255 : (2 * a - 1) * (name === 'subject' ? 2 : 1)
    }
  }
  save('input', input)
  const original = input.slice()
  const start = performance.now()
  const output = network.infer()
  assert.deepEqual(input, original)
  const entries = {}
  for (const [k, v] of Object.entries(output)) {
    const { data, width: w, height: h, channels: c, pitch } = v
    const packed = new Float32Array(w * h * c)
    for (let j = 0; j < w * h; j++) for (let i = 0; i < c; i++) packed[j * c + i] = data[j * pitch + i]
    assert(packed.every(Number.isFinite))
    entries[k] = [h, w, c]
    save(k, packed)
  }
  manifest.push({
    key,
    name,
    width,
    height,
    entries,
    bytes: network.memory,
    ms: Math.round(performance.now() - start),
  })
}
writeFileSync(join(dir, 'inputs.json'), JSON.stringify(manifest, null, 2))
console.log('Prepared', manifest.length, 'model comparisons')
