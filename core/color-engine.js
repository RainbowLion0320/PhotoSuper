// Little CMS 2 is compiled as an isolated WASI reactor. Only data
// explicitly passed to this module is visible inside it.
import { wasm } from '#color-bundle'
import { check } from './surface.js'

let runtime
const limit = 32768
const reserve = limit * 5 * 4
export const labD50 = Object.freeze({ mode: 'Lab', channels: 3 })
export const colorIntents = ['perceptual', 'relative', 'saturation', 'absolute']
function start() {
  if (runtime) return runtime
  check(typeof WebAssembly !== 'undefined', '当前环境无法运行本地色彩转换模块')
  const module = new WebAssembly.Module(wasm)
  const stubs = Object.create(null)
  for (const { name, module: ns, kind } of WebAssembly.Module.imports(module)) {
    check(ns === 'wasi_snapshot_preview1' && kind === 'function', '色彩转换模块需要未知接口')
    stubs[name] = () => 8 // no host file descriptors or other capabilities
  }
  stubs.proc_exit = () => {
    throw Error('色彩转换模块意外停止')
  }
  const machine = new WebAssembly.Instance(module, { wasi_snapshot_preview1: stubs }).exports
  machine._initialize()
  const input = machine.malloc(reserve),
    output = machine.malloc(reserve)
  check(input && output, '色彩转换缓冲区不足')
  runtime = { machine, input, output, transforms: new Map() }
  return runtime
}
export function engineVersion() {
  const v = start().machine.cmsGetEncodedCMMversion()
  return Math.trunc(v / 1000) + '.' + Math.trunc((v % 1000) / 10) + '.' + (v % 10)
}
function failure(api, message) {
  const p = api.last_error()
  const data = new Uint8Array(api.memory.buffer, p, 256)
  const end = data.indexOf(0)
  throw Error(message + (end > 0 ? ' · ' + new TextDecoder().decode(data.subarray(0, end)) : ''))
}
function open(api, profile, linear = false) {
  const bytes = profile.bytes,
    size = bytes.byteLength
  check(bytes instanceof Uint8Array && size >= 132 && size <= 16777216, '不支持此配置文件大小')
  const code = String.fromCharCode(...bytes.subarray(16, 20))
  check({ 'RGB ': 3, CMYK: 4, GRAY: 1, 'Lab ': 3, 'XYZ ': 3 }[code] === profile.channels, '颜色通道不匹配')
  const p = api.malloc(size)
  check(p, '配置文件过大，色彩引擎内存不足')
  try {
    new Uint8Array(api.memory.buffer, p, size).set(bytes)
    const id = api.open_profile(p, size, linear ? 1 : 0)
    if (!id) failure(api, linear ? '该 ICC 不支持线性 HDR 变换' : '无法打开 ICC 配置文件')
    return id
  } finally {
    api.free(p)
  }
}
export function validateProfile(profile) {
  const { machine: api } = start()
  api.cmsCloseProfile(open(api, profile))
  return profile
}
let seq = 0
const ids = new WeakMap()
function unique(p) {
  if (!p) return 0
  if (!ids.has(p)) ids.set(p, ++seq)
  return ids.get(p)
}
function handleFor(input, output, opts) {
  const { machine: api, transforms } = start()
  const { proof, bytes, alpha, intent, linearIn, linearOut, paper, black, gamut } = opts
  const key = [
    unique(input),
    unique(output),
    unique(proof),
    unique(opts.lookup),
    bytes,
    +alpha,
    intent,
    +linearIn,
    +linearOut,
    +paper,
    +black,
    +gamut,
  ].join('-')
  let entry = transforms.get(key)
  if (entry) {
    transforms.delete(key)
    transforms.set(key, entry)
    return entry
  }
  let a, b, c
  try {
    if (!opts.lookup || input !== labD50 || output !== labD50) {
      a = open(api, input, linearIn)
      b = open(api, output, linearOut)
    }
    if (proof || opts.lookup) c = open(api, proof || opts.lookup)
    const id = opts.lookup
      ? api.make_lookup(a || 0, c, b || 0, bytes, +alpha, intent)
      : api.make_transform(a, b, c || 0, bytes, +alpha, intent, +paper, +black, +gamut)
    if (!id) failure(api, '不能建立此 ICC 颜色转换，请检查配置文件的输入和输出方向')
    entry = { id }
    transforms.set(key, entry)
    while (transforms.size > 12) {
      const [name, old] = transforms.entries().next().value
      api.cmsDeleteTransform(old.id)
      old.id = 0
      transforms.delete(name)
    }
    return entry
  } finally {
    if (c) api.cmsCloseProfile(c)
    if (b) api.cmsCloseProfile(b)
    if (a) api.cmsCloseProfile(a)
  }
}

// RGB(A) and gray samples are normalized integer values or float32.
// CMYK float uses the native Little CMS percentage convention. Alpha is
// an independent channel that bypasses tone reproduction and gamut mapping.
export function colorTransform(input, output, options = {}) {
  const bytes = options.bytes ?? 1,
    alpha = !!options.alpha
  const intent = colorIntents.indexOf(options.intent ?? 'relative')
  check([1, 2, 4].includes(bytes) && intent !== -1, 'ICC 位深或转换意图无效')
  const opts = {
    bytes,
    alpha,
    intent,
    proof: options.proof,
    lookup: options.lookup,
    linearIn: !!options.linearIn,
    linearOut: !!options.linearOut,
    paper: !!options.paper,
    black: options.black !== false,
    gamut: !!options.gamut,
  }
  check(!opts.lookup || (!opts.proof && !opts.gamut), 'ICC 查找表和校样需分别计算')
  check(!opts.gamut || (opts.proof && bytes !== 4), '色域检查需要整数采样的校样配置文件')
  check(input?.channels && output?.channels, '缺少颜色转换的来源或目标配置文件')
  const ctx = start(),
    api = ctx.machine
  let entry = handleFor(input, output, opts),
    src,
    dst
  const n = input.channels + Number(alpha),
    m = output.channels + Number(alpha)
  const Type = bytes === 4 ? Float32Array : bytes === 2 ? Uint16Array : Uint8Array
  function buffers() {
    if (!entry.id) entry = handleFor(input, output, opts)
    if (src?.buffer !== api.memory.buffer) {
      src = new Type(api.memory.buffer, ctx.input, reserve / bytes)
      dst = new Type(api.memory.buffer, ctx.output, reserve / bytes)
    }
  }
  function apply(data, target, alternate = false) {
    const count = data.length / n
    const correct = (a) => a instanceof Type || (bytes === 1 && a instanceof Uint8ClampedArray)
    check(Number.isInteger(count) && correct(data), '颜色输入通道或采样类型不一致')
    const output = target ?? new Type(count * m)
    check(correct(output) && output.length === count * m, '颜色输出缓冲区长度或采样类型不一致')
    buffers()
    if (opts.gamut) api.mark_gamut(alternate ? 1 : 0)
    for (let start = 0; start < count; start += limit) {
      const size = Math.min(limit, count - start)
      src.set(data.subarray(start * n, (start + size) * n))
      api.cmsDoTransform(entry.id, ctx.input, ctx.output, size)
      if (src.buffer !== api.memory.buffer) buffers()
      output.set(dst.subarray(0, size * m), start * m)
    }
    return output
  }
  // A synchronous pixel adapter for the PSD channel codec. The two
  // scratch spans are fixed-size, independent of document dimensions.
  function pixel(r, g, b, k, result) {
    buffers()
    src[0] = r
    src[1] = g
    src[2] = b
    src[3] = k
    api.cmsDoTransform(entry.id, ctx.input, ctx.output, 1)
    if (src.buffer !== api.memory.buffer) buffers()
    for (let i = 0; i < m; i++) result[i] = dst[i]
    return result
  }
  return { apply, pixel }
}
