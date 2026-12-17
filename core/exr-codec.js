import { loadBlock } from '#exr-block'
import { check } from './surface.js'
import { exrMethods } from './exr-index.js'

let module
// One private instance per read/write, released with the file. It cannot
// retain a pointer to another document, read a path or import host code.
export function blockCodec() {
  let wasm
  return (part, b, input, rawSize, encode = false) => {
    const code = part.compression
    check(rawSize > 0 && rawSize <= 90 * 1024 * 1024, 'EXR 单块解压尺寸过大')
    if (!code || (!encode && input.length === rawSize)) {
      check(input.length === rawSize, 'EXR 未压缩数据长度不符')
      return input
    }
    check(code > 0 && code < 10, '暂不支持 EXR 的 ' + exrMethods[code] + ' 压缩')
    const ch = part.layout,
      total = ch.length + input.length
    check(total <= 96 * 1024 * 1024 && ch.length <= 65536, 'EXR 压缩块或通道列表过大')
    module ??= new WebAssembly.Module(loadBlock())
    wasm ??= new WebAssembly.Instance(module).exports
    try {
      const address = wasm.reserve_bytes(total)
      const u = new Uint8Array(wasm.memory.buffer, address, total)
      u.set(ch, 0)
      u.set(input, ch.length)
      const len = wasm.exr_block(
        code,
        encode,
        part.quality ?? 45,
        b.width,
        b.height,
        part.data.y + b.y,
        ch.length,
        rawSize,
      )
      if (len > 0 && (encode ? len <= rawSize : len === rawSize))
        return new Uint8Array(wasm.memory.buffer, wasm.result_bytes(), len).slice()
    } catch {
      wasm = undefined
    }
    throw Error(
      'EXR ' +
        exrMethods[code].toUpperCase() +
        ' 数据块' +
        (encode ? '压缩' : '解码') +
        '失败 · ' +
        b.x +
        ', ' +
        b.y,
    )
  }
}
let halfTable
export function halfFloat(bits) {
  if (!halfTable) {
    halfTable = Float32Array.from({ length: 65536 }, (_, v) => {
      const negative = v >> 15,
        exponent = (v >> 10) & 31,
        m = v & 1023
      const x = !exponent
        ? m * 2 ** -24
        : exponent === 31
          ? m
            ? NaN
            : Infinity
          : (1 + m / 1024) * 2 ** (exponent - 15)
      return negative ? -x : x
    })
  }
  return halfTable[bits]
}
const f32 = new Float32Array(1),
  u32 = new Uint32Array(f32.buffer)
export function halfBits(value) {
  f32[0] = value
  const v = u32[0],
    sign = (v >>> 16) & 0x8000,
    exp = (v >>> 23) & 255,
    fraction = v & 0x7fffff
  if (exp === 255) return sign | (fraction ? 0x7e00 : 0x7c00)
  if (exp > 142) return sign | 0x7c00
  if (exp < 102) return sign
  // Round both normal and subnormal significands to nearest, ties to even.
  const digits = exp < 113 ? 0x800000 | fraction : fraction
  const shift = exp < 113 ? 126 - exp : 13
  const rounded = (digits + (1 << (shift - 1)) - 1 + ((digits >>> shift) & 1)) >>> shift
  return sign | ((Math.max(0, exp - 112) << 10) + rounded)
}
