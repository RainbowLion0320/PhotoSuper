// The caller supplies only our bundled model. No model interpreter, URL or
// file path is exposed by an editing command or read from a PSD.
import { inflateBounded } from './channel-bytes.js'
import { view } from './resources.js'
import { check } from './surface.js'
const align = (n) => (n + 3) & ~3
const limit = 512 * 1024 * 1024
const shape = (size, channels, width = size, height = size) => ({
  size,
  width,
  height,
  channels,
  pitch: align(channels),
  bytes: width * height * align(channels) * 4,
})

// Plan a fixed arena. Reuse a tensor's span after its final consumer and
// keep residual branches and outputs live until their last use.
function plan(graph, offset, width, height) {
  const spec = (size, channels) =>
    shape(size, channels, (size * width) / graph.pixels, (size * height) / graph.pixels)
  const layers = [spec(graph.pixels, 3)]
  for (const [op, ids, size, channels] of graph.ops) {
    const output = spec(size, channels)
    for (const id of ids) {
      check(id >= 0 && id < layers.length && Number.isInteger(id), '识别模型的输入层异常')
      layers[id].last = layers.length
    }
    layers.push(output)
  }
  for (const id of Object.values(graph.outputs)) layers[id].last = layers.length
  // The input is retained across runs, including its zero-padded channels.
  layers[0].last = layers.length
  let active = [],
    peak = offset
  for (const [index, layer] of layers.entries()) {
    active = active.filter((x) => x.last >= index)
    let pos = offset,
      j = 0
    for (; j < active.length; j++) {
      if (active[j].ptr >= pos + layer.bytes) break
      pos = active[j].ptr + active[j].bytes
    }
    layer.ptr = pos
    active.splice(j, 0, layer)
    peak = Math.max(peak, pos + layer.bytes)
  }
  check(peak <= limit, '识别分辨率超过内存预算')
  return { peak, layers }
}

function gate(values, src, dst, start, mid) {
  const channels = src.channels,
    count = src.width * src.height
  const input = src.ptr / 4,
    output = dst.ptr / 4
  const mean = new Float64Array(channels),
    hidden = new Float64Array(mid)
  return () => {
    mean.fill(0)
    for (let i = input, end = i + count * channels; i < end; i += channels)
      for (let j = 0; j < channels; j++) mean[j] += values[i + j]
    let p = start / 4
    for (let i = 0; i < mid; i++) {
      let sum = 0
      for (let j = 0; j < channels; j++) sum += values[p++] * mean[j]
      hidden[i] = Math.max(0, sum / count)
    }
    for (let i = 0; i < channels; i++) {
      let sum = 0
      for (let j = 0; j < mid; j++) sum += values[p++] * hidden[j]
      mean[i] = 1 / (1 + Math.exp(-sum))
    }
    for (let i = 0; i < count * channels; i += channels)
      for (let j = 0; j < channels; j++) values[output + i + j] = mean[j] * values[input + i + j]
  }
}

export function selectionNetwork(module, binary, expected, dimensions = {}) {
  const size = view(binary).getUint32(0, true)
  check(size >= 128 && size <= 32 * 1024 * 1024, '识别资源大小异常')
  const bytes = inflateBounded(binary.subarray(4), size)
  const raw = view(bytes)
  check(raw.getUint32(0) === 0x50734e32, '识别资源格式异常')
  const end = 8 + raw.getUint32(4, true)
  const graph = JSON.parse(new TextDecoder().decode(bytes.subarray(8, end)))
  check(graph.model === expected && graph.ops.length <= 320 && end <= size, '识别模型版本不匹配')
  const instance = new WebAssembly.Instance(module)
  const api = instance.exports
  const base = api.__heap_base.value
  const count = (size - end) / 4
  check(Number.isInteger(count) && count > 0, '识别参数长度异常')
  const { width = graph.pixels, height = graph.pixels } = dimensions
  check(
    expected === 'portrait'
      ? width % 32 === 0 &&
          height % 32 === 0 &&
          width > 0 &&
          height > 0 &&
          Math.max(width, height) <= 1024 &&
          width * height <= 524288
      : width === graph.pixels && height === graph.pixels,
    '识别预览比例不正确',
  )
  const { layers, peak } = plan(graph, base + count * 4, width, height)
  const more = peak - api.memory.buffer.byteLength
  if (more > 0) api.memory.grow(Math.ceil(more / 65536))
  const values = new Float32Array(api.memory.buffer)
  // Undo lossless byte shuffling directly into little-endian Wasm memory.
  const storage = new Uint8Array(api.memory.buffer, base, count * 4)
  for (let byte = 0; byte < 4; byte++)
    for (let j = byte, i = end + byte * count; j < storage.length; j += 4, i++) storage[j] = bytes[i]
  let position = base
  const steps = graph.ops.map(([op, ids, extent, channels, ...args], i) => {
    const dst = layers[i + 1],
      src = layers[ids[0]],
      other = layers[ids[1]]
    const d = dst.ptr,
      a = src.ptr
    switch (op) {
      case 'conv': {
        const [k, stride, rate, pad, group] = args
        const weights = position
        position += 4 * (dst.pitch + k * k * dst.pitch * (group ? 1 : src.pitch))
        check(
          position <= base + count * 4 &&
            (!group || src.pitch === dst.pitch) &&
            [1, 3, 5].includes(k) &&
            [1, 2].includes(stride) &&
            rate >= 1 &&
            pad >= 0,
          '识别卷积参数异常',
        )
        return () =>
          api.conv(a, d, weights, src.width, dst.width, src.height, dst.height, src.pitch, dst.pitch, ...args)
      }
      case 'ibn': {
        const weights = position
        position += 4 * channels
        check(
          dst.bytes === src.bytes && channels === src.channels && channels <= 96 && channels % 8 === 0,
          '识别归一化通道异常',
        )
        return () => api.ibn(a, d, weights, src.width * src.height, channels, args[0])
      }
      case 'gate': {
        const weights = position
        position += 2 * args[0] * channels * 4
        check(dst.bytes === src.bytes && channels === src.pitch && args[0] === 320, '识别权重尺寸异常')
        return gate(values, src, dst, weights, args[0])
      }
      case 'linear':
      case 'nearest':
        check(src.pitch === dst.pitch, '识别采样通道不一致')
        return () =>
          api.resize(a, d, src.width, dst.width, src.height, dst.height, src.pitch, op === 'linear' ? 1 : 0)
      case 'shuffle':
        check(src.pitch === channels && dst.pitch === channels && src.bytes === dst.bytes, '识别重排通道异常')
        return () => api.shuffle(a, d, src.width * src.height, channels)
      case 'slice': {
        const start = args[0]
        check(start >= 0 && start + channels <= src.channels && src.size === extent, '识别分组通道异常')
        return () => {
          if (dst.pitch !== channels) values.fill(0, d / 4, (d + dst.bytes) / 4)
          api.join(a + start * 4, d, src.width * src.height, src.pitch, dst.pitch, channels)
        }
      }
      case 'pool3':
        check(
          src.pitch === dst.pitch && src.width === src.height && src.width === dst.width * 2,
          '识别池化尺寸异常',
        )
        return () => api.pool3(a, d, src.width, src.pitch)
      case 'pool':
        check(src.pitch === dst.pitch && extent === Math.ceil(src.size / 2), '识别缩放尺寸异常')
        return () => api.pool(a, d, src.size, extent, src.pitch)
      case 'add':
        check(src.bytes === dst.bytes && other.bytes === dst.bytes, '识别图层尺寸不一致')
        return () => api.add(a, other.ptr, d, dst.bytes / 4, args[0])
      case 'join': {
        const parts = ids.map((i) => layers[i])
        check(
          parts.every((x) => x.size === extent) && parts.reduce((n, x) => n + x.channels, 0) === channels,
          '识别合并层异常',
        )
        return () => {
          let dest = d
          if (dst.pitch !== dst.channels) values.fill(0, d / 4, (d + dst.bytes) / 4)
          for (const x of parts) {
            api.join(x.ptr, dest, dst.width * dst.height, x.pitch, dst.pitch, x.channels)
            dest += 4 * x.channels
          }
        }
      }
      default:
        throw Error('未知识别算子')
    }
  })
  check(position === base + count * 4, '识别参数长度不一致')
  const input = layers[0]
  // Input pixels are interleaved RGB/BGR floats with a fourth padding
  // lane. Output views are private and overwritten by the next inference.
  const data = values.subarray(input.ptr / 4, (input.ptr + input.bytes) / 4)
  const outputs = {}
  for (const [name, i] of Object.entries(graph.outputs)) {
    const l = layers[i]
    outputs[name] = {
      size: l.size,
      width: l.width,
      height: l.height,
      channels: l.channels,
      pitch: l.pitch,
      data: values.subarray(l.ptr / 4, (l.ptr + l.bytes) / 4),
    }
  }
  return {
    input: data,
    size: input.size,
    width,
    height,
    memory: values.byteLength,
    infer() {
      for (const run of steps) run()
      return outputs
    },
  }
}
