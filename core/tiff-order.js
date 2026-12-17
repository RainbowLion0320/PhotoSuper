import { loadOrder } from '#tiff-order'
import { check } from './surface.js'
let module
// One isolated allocation per transcode. No filesystem, network or host calls.
export function changeTiffOrder(bytes, { psb = false, resources = false, toLittle = false } = {}) {
  if (!bytes.length) return bytes
  module ??= new WebAssembly.Module(loadOrder())
  const f = new WebAssembly.Instance(module).exports
  const at = f.allocate(bytes.length)
  check(at, 'TIFF 图层信息过大，不能安全地变换字节顺序')
  new Uint8Array(f.memory.buffer, at, bytes.length).set(bytes)
  const ok = f.convert(Number(resources), Number(psb), Number(toLittle))
  const out = new Uint8Array(f.memory.buffer, f.result(), f.length())
  if (!ok)
    throw Error('无法完整转换 TIFF 图层或资源字节序 · ' + new TextDecoder().decode(out.subarray(0, 250)))
  return out.slice()
}
