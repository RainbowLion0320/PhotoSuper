import { readPsd, writePsdUint8Array } from 'ag-psd/dist/index.js'
import info from 'ag-psd/dist/additionalInfo.js'
import imageResources from 'ag-psd/dist/imageResources.js'
import { withTextPaint } from './text-paint.js'
import { filePathMask } from './paths.js'
import { withEnums } from './psd-enums.js'
import { stackWriter } from './stack-native.js'
import { lineReader, lineWriter } from './line-codec.js'
import { adjustmentWriter } from './adjustment-record.js'
import { styleWriter } from './style-record.js'
import { mixerCodec } from './ink-mixer.js'
import { scanPSD } from './preserve.js'
import { compositePlanes, unpackRows, encodePlane, assembledPlanes } from './merged.js'
import { planeBytes, readPlane, concatBytes } from './channel-bytes.js'
import { writeProcessComposite } from './process-pixels.js'
import { hdrPaint } from './hdr-paint.js'
import { straightData, capturedData } from './precision.js'
import { byteToPhotoshop, photoshopWord } from './precision-word.js'
import { labToRgb, rgbToLab } from './colors.js'
import { clamp01 } from './blend.js'

// Use the 3-plane RGB path purely for sample transport. Masks are single
// channel data and must never be passed through Lab color conversion.
function decodeLab(layer) {
  const a = layer.imageData?.data
  if (a) {
    const max = a.BYTES_PER_ELEMENT === 1 ? 255 : 65535
    const neutral = (max + 1) / 2
    for (let i = 0; i < a.length; i += 4) {
      const c = labToRgb(a[i] / max, a[i + 1] / neutral - 1, a[i + 2] / neutral - 1)
      a[i] = Math.round(c[0] * max)
      a[i + 1] = Math.round(c[1] * max)
      a[i + 2] = Math.round(c[2] * max)
    }
  }
  for (const child of layer.children || []) decodeLab(child)
}
// loadAnalysis already parsed the bounded raw records. A second pass by
// ag-psd can reject sound notes or unknown versions before pixel decoding.
// Scope the skip to this synchronous read and restore callbacks even on failure.
function readArtwork(input, options) {
  const handlers = [
    info.infoHandlersMap.Anno,
    ...[1038, 1073, 1080].map((id) => imageResources.resourceHandlersMap[id]),
  ].filter(Boolean)
  const saved = handlers.map((h) => h.read)
  const skip = (reader, _target, left) => {
    reader.offset += left()
  }
  try {
    for (const h of handlers) h.read = skip
    return lineReader(() => withTextPaint(() => readPsd(input, options)))
  } finally {
    handlers.forEach((h, i) => (h.read = saved[i]))
  }
}
export function readPhotoshop(bytes, options) {
  const mode = bytes[25]
  let input = bytes
  if ([9, 8, 7].includes(mode)) {
    input = new Uint8Array(bytes)
    input[25] = mode === 9 ? 3 : 1
  }
  const psd = mixerCodec(mode, () => withEnums(() => readArtwork(input, options)))
  psd.colorMode = mode
  if (mode === 9) {
    decodeLab(psd)
    if (psd.imageData) readLabComposite(psd, bytes)
  }
  return psd.bitsPerChannel === 32 ? hdrPaint(psd) : psd
}
export { rgbToLab } from './colors.js'
export function toLabPixels(p, depth) {
  const a = p.data
  const scale = a.BYTES_PER_ELEMENT === 1 ? 255 : 65535
  const max = depth === 8 ? 255 : 65535
  const neutral = (max + 1) / 2
  const data = depth === 8 ? new Uint8Array(a.length) : new Uint16Array(a.length)
  for (let i = 0; i < a.length; i += 4) {
    const [l, x, y] = rgbToLab(a[i] / scale, a[i + 1] / scale, a[i + 2] / scale)
    data[i] = Math.round(l * max)
    data[i + 1] = Math.min(max, Math.max(0, Math.round(neutral * (1 + x))))
    data[i + 2] = Math.min(max, Math.max(0, Math.round(neutral * (1 + y))))
    data[i + 3] = Math.round((a[i + 3] / scale) * max)
  }
  return { data, width: p.width, height: p.height }
}
export function colorData(canvas, mode, depth) {
  if (!canvas) return
  const raw = straightData(canvas) || capturedData(canvas)
  if (depth === 16 && mode === 'Grayscale' && !(raw?.data instanceof Float32Array)) {
    // Photoshop's single channel stores luminance. Round the weighted
    // result once, not the three contributing values independently.
    const { width, height } = canvas
    const { data: a } = raw || canvas.getContext('2d').getImageData(0, 0, width, height)
    const words = a instanceof Uint16Array
    let data
    for (let i = 0; i < a.length; i += 4) {
      const gray = a[i] === a[i + 1] && a[i] === a[i + 2]
      if (words && gray) continue
      data ??= new Uint16Array(a)
      const value = (0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]) * (words ? 1 : 257)
      data[i] = data[i + 1] = data[i + 2] = photoshopWord(Math.round(value))
      if (!words) data[i + 3] = byteToPhotoshop[a[i + 3]]
    }
    return data ? { width, height, data } : raw
  }
  // For authored display pixels, expand to the nearest 16-bit file values
  // that survive a native save. Never requantize source words or floats.
  if (depth === 16 && mode !== 'CMYK' && (!raw || raw.data.BYTES_PER_ELEMENT === 1)) {
    const { width, height } = canvas
    const pixels = raw || canvas.getContext('2d').getImageData(0, 0, width, height)
    if (mode === 'Lab') {
      const result = toLabPixels(pixels, 16)
      for (let i = 0; i < result.data.length; i++) result.data[i] = photoshopWord(result.data[i])
      return result
    }
    const data = new Uint16Array(pixels.data.length)
    for (let i = 0; i < data.length; i++) data[i] = byteToPhotoshop[pixels.data[i]]
    return { width, height, data }
  }
  if (mode !== 'Lab') return raw
  return toLabPixels(raw || canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), depth)
}
// PSD knots use signed 8.24 document-relative coordinates. Round once at
// the file boundary. Truncating on each write slowly displaces paths when
// switching between two recorded positions and saving each time.
function alignPaths(psd) {
  const mask = (m) => filePathMask(m, psd)
  const layer = (l) =>
    l.children || l.vectorMask
      ? { ...l, children: l.children?.map(layer), vectorMask: mask(l.vectorMask) }
      : l
  const r = psd.imageResources
  // Image resource 3000 contains one root per saved path. If any path has
  // live shape metadata, Photoshop rejects an empty descriptor list for
  // another path (including a saved work path). Represent those as ordinary
  // curves without turning the other live shapes into arbitrary paths.
  const origins = r?.savedPaths?.some(p => p.vectorOrigination)
  const savedPath = (p) => {
    const result = mask(p)
    if (!origins || result.vectorOrigination?.keyDescriptorList?.length) return result
    const count = Math.max(1, result.paths?.filter((part, i) => !i || part.operation).length || 0)
    return {
      ...result,
      vectorOrigination: {
        keyDescriptorList: Array.from({ length: count }, (_, keyOriginIndex) => ({
          keyOriginIndex, keyShapeInvalidated: true,
        })),
      },
    }
  }
  return {
    ...psd,
    children: psd.children?.map(layer),
    imageResources: r && {
      ...r,
      workPath: mask(r.workPath),
      savedPaths: r.savedPaths?.map(savedPath),
    },
  }
}
export function writePhotoshop(psd, options) {
  const mode = psd.colorMode
  if (psd.bitsPerChannel === 32) psd = hdrPaint(psd, true)
  const proxy =
    mode === 9
      ? {
          ...psd,
          colorMode: 3,
          imageData: psd.imageData.process ? psd.imageData : toLabPixels(psd.imageData, psd.bitsPerChannel),
        }
      : mode === 8
        ? { ...psd, colorMode: 1 }
        : psd
  const fresh = mixerCodec(mode, () =>
    withEnums(() =>
      withTextPaint(() =>
        adjustmentWriter(() =>
          styleWriter(() => lineWriter(() => stackWriter(() => writePsdUint8Array(alignPaths(proxy), options)))),
        ),
      ),
    ),
  )
  fresh[25] = mode
  if (mode === 4 || (mode === 9 && psd.imageData.process))
    return writeProcessComposite(fresh, psd.imageData?.process)
  return mode === 9 ? writeLabComposite(fresh, proxy.imageData) : fresh
}

// In a Lab composite the no-ink white point has neutral a/b. RGB white
// matting would bias both chroma planes toward the edge of the gamut.
// Decode the raw planes before rounding back to integer samples.
function readLabComposite(psd, bytes) {
  const scan = scanPSD(bytes)
  if (!scan.hasMergedAlpha) return
  const { width, height, depth, psb } = scan
  const a = psd.imageData.data
  const max = depth === 8 ? 255 : 65535,
    neutral = (max + 1) / 2
  const planes = compositePlanes(bytes, scan)
    .list.slice(0, 4)
    .map((p) => readPlane(unpackRows(p, (width * depth) / 8, height, psb), depth, width, height))
  for (let k = 0, i = 0; k < width * height; k++, i += 4) {
    const alpha = planes[3][k] / max
    if (alpha <= 0 || alpha >= 1) continue
    const c = labToRgb(
      clamp01(1 + (planes[0][k] / max - 1) / alpha),
      (planes[1][k] / neutral - 1) / alpha,
      (planes[2][k] / neutral - 1) / alpha,
    )
    for (let j = 0; j < 3; j++) a[i + j] = Math.round(c[j] * max)
  }
}
function writeLabComposite(bytes, p) {
  const scan = scanPSD(bytes)
  if (!scan.hasMergedAlpha) return bytes
  const { width, height, depth, psb } = scan
  const { list, codec } = compositePlanes(bytes, scan)
  const max = depth === 8 ? 255 : 65535,
    neutral = (max + 1) / 2
  for (let j = 0; j < 3; j++) {
    const values = new p.data.constructor(width * height)
    for (let k = 0, i = 0; k < values.length; k++, i += 4) {
      const a = p.data[i + 3] / max
      const white = j === 0 ? max : neutral
      values[k] = Math.round(white + (p.data[i + j] - white) * a)
    }
    list[j] = encodePlane(planeBytes(values, depth, width, height), (width * depth) / 8, height, psb, codec)
  }
  return concatBytes([bytes.subarray(0, scan.composite), ...assembledPlanes(list, codec)])
}
