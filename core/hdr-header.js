// Photoshop 27.4 rejects RGB and grayscale 32-bit documents without the
// HDR toning section, even when the layers and composite are valid. Use
// the same defaults as a new document. Retain authored HDR data verbatim.
import { writePsdUint8Array } from 'ag-psd'
import { be32, view } from './resources.js'
import { check } from './surface.js'
import { concatBytes } from './channel-bytes.js'

let defaults
export function colorModeBlock(depth) {
  if (depth !== 32) return be32(0)
  if (!defaults) {
    const imageData = { width: 1, height: 1, data: new Float32Array([0, 0, 0, 1]) }
    const bytes = writePsdUint8Array({ width: 1, height: 1, colorMode: 3, bitsPerChannel: 32, imageData })
    const length = view(bytes).getUint32(26)
    check(
      length >= 8 && length <= bytes.length - 30 && view(bytes).getUint32(30) === 0x68647274,
      '无法初始化 HDR 色调设置',
    )
    defaults = bytes.slice(26, 30 + length)
  }
  return defaults.slice()
}

export function convertedColorBlock(bytes, scan, mode, depth) {
  const current = bytes.subarray(26, scan.resources)
  if (depth === 32) return scan.depth === 32 && current.length > 4 ? current : colorModeBlock(32)
  return scan.depth !== 32 && mode === scan.mode ? current : be32(0)
}

// Apply only to an edited copy. A no-op save stays byte-identical.
export function restoreToning(bytes) {
  const v = view(bytes)
  if (v.getUint16(22) !== 32 || v.getUint32(26) !== 0) return bytes
  return concatBytes([bytes.subarray(0, 26), colorModeBlock(32), bytes.subarray(30)])
}
