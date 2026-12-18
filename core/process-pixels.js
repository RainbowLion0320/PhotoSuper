// Keep all four process components in file polarity (1 = no ink). The main
// tile holds C', M', Y' and alpha in the same slots as RGBA. A fourth color
// plane follows this tile only in CMYK documents, never in a pixel mask.
import helpers from 'ag-psd/dist/helpers.js'
import { genericCmyk } from './generic-cmyk.js'
import { inkCodec } from './color-record.js'
import { labToRgb, rgbToLab } from './colors.js'
import { clamp01 } from './blend.js'
import { readPlane, planeBytes, maxSample, concatBytes } from './channel-bytes.js'
import { compositePlanes, unpackRows, encodePlane, assembledPlanes } from './merged.js'
import { layerBytes, unchangedPixels } from './pixel-preservation.js'
import { scanPSD } from './preserve.js'
import { photoshopWord } from './precision-word.js'
import { paperWord } from './word-blend.js'
import { straightData, capturedData } from './precision.js'

const sources = new WeakMap(),
  paintMaps = new WeakMap(),
  indices = new WeakMap()
const defaultCodec = { decode: helpers.cmykToRgbValues, encode: genericCmyk }
const labCodecs = new Map()
function labCodec(depth) {
  if (labCodecs.has(depth)) return labCodecs.get(depth)
  const max = maxSample(depth),
    neutral = (max + 1) / (2 * max)
  // Adapt D50 Lab to the same normalized plate interface. Neutral a/b
  // sit exactly at 128 or 32768, not half an integer below that.
  const codec = {
    lab: true,
    neutral,
    encode(r, g, b, out) {
      const v = rgbToLab(r, g, b)
      out[0] = 1 - v[0]
      out[1] = 1 - neutral * (1 + v[1])
      out[2] = 1 - neutral * (1 + v[2])
      out[3] = 0
    },
    decode(c, m, y, k, out) {
      const v = labToRgb(1 - c, (1 - m) / neutral - 1, (1 - y) / neutral - 1)
      for (let i = 0; i < 3; i++) out[i] = v[i] * 255
    },
  }
  labCodecs.set(depth, codec)
  return codec
}
export const separatedMode = (d) => d.mode === 'CMYK' || d.mode === 'Lab'
export function processCodec(doc) {
  if (doc.mode === 'Lab') return labCodec(doc.depth)
  const codec = inkCodec(doc)
  return !codec ? defaultCodec : codec.encode ? codec : { decode: codec.decode, encode: defaultCodec.encode }
}

export function rememberInks(canvas, bytes, scan, record) {
  if (!canvas || !scan || ![4, 9].includes(scan.mode) || ![8, 16].includes(scan.depth)) return
  const width = record ? record.right - record.left : scan.width,
    height = record ? record.bottom - record.top : scan.height
  if (!width || !height || canvas.width !== width || canvas.height !== height) return
  const source = { bytes, scan, record, width, height }
  sources.set(canvas, source)
  indices.set(bytes, scan)
}
// Preserve the file-polarity plates that a canvas alone cannot represent.
export function plateSource(canvas) {
  const src = sources.get(canvas)
  if (!src || src.edited) return src
  const { bytes, scan, record, width, height, map } = src
  return { bytes, scan, record, width, height, map: map && { coordinates: map.coordinates } }
}
export function restorePlateSource(canvas, src) {
  sources.set(canvas, src)
  if (src.bytes) indices.set(src.bytes, src.scan)
}
function decode(source) {
  if (source.plates) return source
  const { bytes, record, scan, width, height } = source
  const { psb, depth } = scan
  const ids = scan.mode === 9 ? [0, 1, 2] : [0, 1, 2, 3]
  let values
  if (record) {
    const channels = ids.map((id) => record.channels.find((c) => c.id === id))
    if (channels.some((c) => !c || c.length <= 2)) return
    values = channels.map((c) =>
      readPlane(layerBytes(bytes, c, width, height, depth, psb), depth, width, height),
    )
  } else {
    const { list } = compositePlanes(bytes, scan)
    if (scan.hasMergedAlpha) ids.push(ids.length)
    if (ids.length > list.length) return
    values = ids.map((id) =>
      readPlane(unpackRows(list[id], (width * depth) / 8, height, psb), depth, width, height),
    )
  }
  if (scan.mode === 9 && values.length === 4) values.splice(3, 0, null)
  source.plates = values
  source.max = maxSample(depth)
  return source
}
function matchesSource(src, doc) {
  return (
    src &&
    (src.scan
      ? src.scan.mode === (doc.mode === 'Lab' ? 9 : 4) && src.scan.depth === doc.depth
      : src.plates.length === (doc.mode === 'Lab' ? 3 : 4) && src.max === maxSample(doc.depth))
  )
}
function backing(canvas, layer, b) {
  let source = sources.get(canvas)
  if (source) return matchesSource(source, b.document) ? decode(source) : null
  const map = layer?.sampleMap?.canvas === canvas ? layer.sampleMap : null
  const edit = layer?.prePaint
  if (map) {
    const bytes = layer.carried?.bytes || b.document.original
    if (!bytes) return
    const scan = indices.get(bytes) || scanPSD(bytes)
    const record = layer.carried?.record || scan.records[layer.source ?? layer.cloneSource]
    if (!record || ![4, 9].includes(scan.mode)) return
    source = { bytes, scan, record, width: map.sourceWidth, height: map.sourceHeight, map }
    sources.set(canvas, source)
    indices.set(bytes, scan)
    return decode(source)
  }
  if (!edit) return
  const previous = sources.get(edit.canvas)
  if (!matchesSource(previous, b.document)) return
  const dx = layer.left - edit.left,
    dy = layer.top - edit.top
  let patch = paintMaps.get(canvas)
  if (!patch || patch.previous !== previous || patch.dx !== dx || patch.dy !== dy) {
    patch = { previous, dx, dy, area: unchangedPixels(edit.canvas, canvas, dx, dy) }
    paintMaps.set(canvas, patch)
  }
  if (!patch.area || !decode(previous)) return
  return { ...previous, area: patch.area }
}
export function separate(a, b, canvas = null, layer = null, hidden = false) {
  if (!a || !b.ink) return a
  const { encode } = b.ink
  const source = canvas && backing(canvas, layer, b)
  // A freshly painted layer will be stored as straight device samples.
  // Match that conversion before blending translucent edges. Imported
  // plates already have their own values and take the direct path below.
  const depth = canvas && layer && b.document?.depth
  const authoredLab =
    depth === 16 &&
    b.ink.lab &&
    ((straightData(canvas) || capturedData(canvas))?.data.BYTES_PER_ELEMENT ?? 1) === 1
  const device =
    depth === 8
      ? (v) => Math.round(clamp01(v) * 255) / 255
      : depth === 16 && (authoredLab || !b.ink.lab)
        ? (v) => photoshopWord(Math.round(clamp01(v) * 65535)) / 65535
        : depth === 16
          ? (v) => Math.round(clamp01(v) * 65535) / 65535
          : clamp01
  const row = canvas?.width,
    ox = b.x - (layer?.left || 0),
    oy = b.y - (layer?.top || 0)
  const tmp = [0, 0, 0, 0]
  let lastR, lastG, lastB
  const black = (a.black = new Float32Array(a.length / 4))
  for (let i = 0, j = 0; i < a.length; i += 4, j++) {
    if (!hidden && !a[i + 3]) continue
    if (source) {
      const x = ox + (j % b.w),
        y = oy + Math.floor(j / b.w)
      const { area, map, plates, max, width } = source
      if (!area || area.keep[y * row + x]) {
        let pos
        if (map) {
          const [u, v, m, n, tx, ty] = map.coordinates
          const mx = x + (area?.dx || 0),
            my = y + (area?.dy || 0)
          pos = u * mx + m * my + tx + (v * mx + n * my + ty) * width
        } else pos = x + (area?.dx || 0) + (y + (area?.dy || 0)) * width
        const scale = plates[4]?.[pos] || max
        a[i] = clamp01(1 - (max - plates[0][pos]) / scale)
        const white = b.ink.lab ? (max + 1) / 2 : max,
          neutral = white / max
        a[i + 1] = clamp01(neutral + (plates[1][pos] - white) / scale)
        a[i + 2] = clamp01(neutral + (plates[2][pos] - white) / scale)
        black[j] = plates[3] ? clamp01(1 - (max - plates[3][pos]) / scale) : 1
        continue
      }
    }
    if (lastR !== a[i] || lastG !== a[i + 1] || lastB !== a[i + 2]) {
      lastR = a[i]
      lastG = a[i + 1]
      lastB = a[i + 2]
      encode(lastR, lastG, lastB, tmp)
    }
    a[i] = device(1 - tmp[0])
    a[i + 1] = device(1 - tmp[1])
    a[i + 2] = device(1 - tmp[2])
    black[j] = device(1 - tmp[3])
    if (authoredLab) a[i + 3] = device(a[i + 3])
  }
  return a
}

const paperSample = (v, coverage, max) =>
  max === 65535 && coverage > 0 && coverage < 1
    ? paperWord(Math.round(clamp01(v) * max), Math.round(coverage * max))
    : Math.round((1 - (1 - clamp01(v)) * coverage) * max)
const axisSample = (v, coverage, max, white) =>
  white === max ? paperSample(v, coverage, max) : Math.round(white + (clamp01(v) * max - white) * coverage)

export function showInks(a, codec, depth = 0) {
  const p = [0, 0, 0]
  const max = depth && maxSample(depth)
  const white = codec.lab ? (max + 1) / 2 : max
  for (let i = 0, j = 0; i < a.length; i += 4, j++) {
    if (!a[i + 3]) continue
    if (max) {
      // Preview the actual merged plates. Fractional ink carried through
      // an ICC conversion can change a display value after save/reopen.
      // Match captureInks, then undo the paper matte at the stored alpha.
      const coverage = clamp01(a[i + 3])
      const alpha = Math.round(coverage * max)
      a[i + 3] = alpha / max
      if (!alpha) continue
      const neutral = 1 - white / max
      codec.decode(
        clamp01((max - paperSample(a[i], coverage, max)) / alpha),
        clamp01(neutral + (white - axisSample(a[i + 1], coverage, max, white)) / alpha),
        clamp01(neutral + (white - axisSample(a[i + 2], coverage, max, white)) / alpha),
        clamp01((max - paperSample(a.black[j], coverage, max)) / alpha),
        p,
      )
    } else codec.decode(1 - a[i], 1 - a[i + 1], 1 - a[i + 2], 1 - a.black[j], p)
    // Quantize a byte preview directly from the ICC result. Storing it
    // in a normalized float first can shift a half-step across the tie.
    for (let k = 0; k < 3; k++) a[i + k] = clamp01((depth === 8 ? Math.round(p[k]) : p[k]) / 255)
  }
  delete a.black
  return a
}

// A merged CMYK image is matted against paper. The layer channels are
// straight. Never separate the RGB display result to recover process black.
export function processOutput(doc) {
  const { width, height, depth } = doc,
    Type = depth === 8 ? Uint8Array : Uint16Array
  const planes = Array.from({ length: doc.mode === 'Lab' ? 3 : 4 }, () => new Type(width * height))
  return { width, height, data: new Type(width * height * 4), process: planes }
}
// A full-coverage source can be checked one plate at a time. A
// projected, edited or foreign canvas must take the normal paint path.
export function originalInks(doc, canvas, layer = false) {
  const source = canvas && sources.get(canvas)
  if (!matchesSource(source, doc) || !source.scan || Boolean(source.record) !== layer || source.map ||
      source.width !== doc.width || source.height !== doc.height) return
  return decode(source)
}

// Merged ink plates already include their paper matte. Reading them
// through straight color and applying paperWord a second time can lose a
// file bit, particularly when a non-grid plate shares a grid alpha.
export function storedInks(doc, canvas) {
  const decoded = originalInks(doc, canvas)
  if (!decoded) return
  const { plates, max } = decoded
  const result = processOutput(doc)
  for (let k = 0; k < result.process.length; k++) result.process[k].set(plates[k])
  const alpha = plates[4]
  for (let j = 0; j < doc.width * doc.height; j++) result.data[j * 4 + 3] = alpha ? alpha[j] : max
  return result
}

export function captureInks(out, b, a) {
  const max = out.data.BYTES_PER_ELEMENT === 2 ? 65535 : 255
  const [c, m, y, k] = out.process
  const white = k ? max : (max + 1) / 2
  for (let row = 0, j = 0; row < b.h; row++) {
    let at = (b.y + row) * out.width + b.x
    for (let x = 0; x < b.w; x++, j++, at++) {
      const i = j * 4,
        coverage = clamp01(a[i + 3])
      c[at] = paperSample(a[i], coverage, max)
      m[at] = axisSample(a[i + 1], coverage, max, white)
      y[at] = axisSample(a[i + 2], coverage, max, white)
      if (k) k[at] = paperSample(a.black[j], coverage, max)
      out.data[at * 4 + 3] = Math.round(coverage * max)
    }
  }
}
export function writeProcessComposite(bytes, process) {
  if (!process) return bytes
  const scan = scanPSD(bytes),
    { width, height, depth, psb } = scan
  const { list, codec, trailing } = compositePlanes(bytes, scan)
  for (let i = 0; i < process.length; i++) {
    const raw = planeBytes(process[i], depth, width, height)
    list[i] = encodePlane(raw, (width * depth) / 8, height, psb, codec)
  }
  return concatBytes([bytes.subarray(0, scan.composite), ...assembledPlanes(list, codec), trailing])
}

export function attachProcess(canvas, planes, depth) {
  sources.set(canvas, {
    width: canvas.width,
    height: canvas.height,
    plates: planes,
    max: maxSample(depth),
    edited: true,
  })
}
export function editedPlanes(canvas, doc) {
  const source = canvas && sources.get(canvas)
  if (!separatedMode(doc) || !matchesSource(source, doc)) return
  if (source.edited) return source.plates
  // A flat PSD has no layer record to copy. When its composite becomes a
  // background layer, keep the actual ink/PCS plates, not the clipped RGB
  // preview. This also lets subsequent paint retain untouched pixels.
  if (!source.scan || source.record || source.map) return
  const decoded = decode(source)
  if (!decoded) return
  const { plates, max } = decoded
  const lab = doc.mode === 'Lab'
  const colors = plates.slice(0, lab ? 3 : 4)
  const alpha = plates[4]
  if (!alpha) return colors
  // Merged channels are over white. A layer stores straight samples.
  return colors.map((plane, c) => {
    const white = lab && c ? (max + 1) / 2 : max
    return plane.map((value, i) =>
      !alpha[i] || alpha[i] === max
        ? value
        : Math.max(0, Math.min(max, Math.round(white + ((value - white) * max) / alpha[i]))),
    )
  })
}
export function devicePlanes(doc, l, p) {
  const cached = editedPlanes(l.canvas, doc)
  if (cached) return cached
  const { width, height, data } = p
  const max = maxSample(doc.depth)
  const Type = doc.depth === 8 ? Uint8Array : Uint16Array
  const result = Array.from({ length: doc.mode === 'CMYK' ? 4 : 3 }, () => new Type(width * height))
  const block = new Float32Array(Math.min(height, 128) * width * 4)
  const ink = processCodec(doc)
  for (let y = 0; y < height; y += 128) {
    const h = Math.min(height - y, 128)
    const a = block.subarray(0, h * width * 4)
    for (let i = 0, j = y * width * 4; i < a.length; i++, j++) a[i] = data[j] / max
    separate(a, { ink, x: l.left, y: l.top + y, w: width, h, document: doc }, l.canvas, l, true)
    for (let i = 0, j = 0, k = y * width; i < a.length; i += 4, j++, k++) {
      result[0][k] = Math.round(max * a[i])
      result[1][k] = Math.round(max * a[i + 1])
      result[2][k] = Math.round(max * a[i + 2])
      if (result[3]) result[3][k] = Math.round(max * a.black[j])
    }
  }
  return result
}

export function processFromRGB(codec, transform) {
  const p = [0, 0, 0],
    v = [0, 0, 0, 0]
  // Preserve the original separation when the RGB adjustment is neutral.
  return (out, r, g, b, k) => {
    codec.decode(1 - r, 1 - g, 1 - b, 1 - k, p)
    const x = p[0] / 255,
      y = p[1] / 255,
      z = p[2] / 255
    transform(v, x, y, z)
    if (Math.abs(v[0] - x) + Math.abs(v[1] - y) + Math.abs(v[2] - z) < 1e-7) {
      out[0] = r
      out[1] = g
      out[2] = b
      out[3] = k
    } else {
      codec.encode(v[0], v[1], v[2], out)
      for (let i = 0; i < 4; i++) out[i] = 1 - out[i]
    }
  }
}
