// Development corpus runner. Inputs stay outside the repository, and
// each camera file runs in its own process so WASM memory can be released.
import '../cli/engine.js'
import { rawSession } from '../core/raw-decode.js'
import { developFrame } from '../core/raw-render.js'
import { developedDocument, rawSourceAt, updateDeveloped } from '../core/raw-record.js'
import { applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { sha256 } from '../cli/files.js'
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'
import { isCameraFile } from '../core/raw-options.js'
import { check } from '../core/surface.js'

function record(folder, row, name, doc, pixels) {
  const bytes = saveDocument(doc)
  const opened = verifySaved(doc, bytes)
  const source = rawSourceAt(opened, doc.layers[0].id)
  check(!source.modified && sha256(source.bytes) === row.sha256, 'RAW 原稿变化')
  const { width, height, data, depth } = pixels
  const planes = []
  for (let n = 0; n < 4; n++) {
    const part = Buffer.alloc((width * height * depth) / 8)
    for (let i = 0; i < width * height; i++) {
      const v = data[i * 4 + n]
      if (depth === 8) part[i] = v
      if (depth === 16) part.writeUInt16BE(v, i * 2)
      if (depth === 32) part.writeFloatBE(v, i * 4)
    }
    planes.push(sha256(part))
  }
  const output = row.sha256 + '-' + name + '.psd'
  row[name] = {
    output,
    width,
    height,
    depth,
    planes,
    profile: pixels.profile,
    settings: source.settings.exposure,
    maskCount: source.settings.masks.length,
    bytes: bytes.length,
  }
  if (folder) writeFileSync(join(folder, output), bytes, { flag: 'wx' })
  return { opened, source }
}
async function camera(file) {
  const row = { file: relative(process.cwd(), file) }
  try {
    const bytes = readFileSync(file),
      filename = basename(file)
    row.sha256 = sha256(bytes)
    const source = { bytes, filename }
    const session = await rawSession(bytes)
    let frame
    try {
      const { width, height, model, format, bits, sensorWidth, sensorHeight, orientation } = session.info
      row.info = { width, height, model, format, bits, sensorWidth, sensorHeight, orientation }
      frame = await session.decode()
    } finally {
      session.close()
    }
    const { source: kind, width, height, decoder, cautions } = frame
    row.decode = { kind, width, height, decoder, cautions }
    let min = Infinity,
      max = -Infinity
    for (const v of frame.data) {
      min = Math.min(min, v)
      max = Math.max(max, v)
    }
    check(Number.isFinite(min + max) && max > min, '无效的传感器输出')
    row.range = [min, max]
    const folder = process.env.PHOTOSUPER_VERIFY_DIR
    const maxSize = Number(process.env.PHOTOSUPER_RAW_SIZE || 768)
    const original = { tone: 'linear', depth: 32, maxSize, embedOriginal: true }
    const pixels = developFrame(frame, original)
    const doc = developedDocument(pixels, original, source)
    const first = record(folder, row, 'scene', doc, pixels)
    const o = {
      ...original,
      tone: 'standard',
      exposure: -0.45,
      shadows: 20,
      contrast: 9,
      texture: 12,
      clarity: 8,
      crop: [0.04, 0.06, 0.93, 0.91],
      masks: [{ type: 'radial', ellipse: [0.4, 0.51, 0.36, 0.28], exposure: 0.65 }],
    }
    const edited = developFrame(frame, o)
    applyOperation(first.opened, updateDeveloped(first.opened, doc.layers[0].id, edited, o, first.source))
    record(folder, row, 'edit', first.opened, edited)
    row.ok = true
  } catch (e) {
    row.ok = false
    row.error = e.message
  }
  console.log(JSON.stringify(row))
}
const inputs = process.argv.slice(2)
if (inputs[0] === '--one') await camera(inputs[1])
else
  for (const input of inputs) {
    const files = statSync(input).isDirectory()
      ? readdirSync(input)
          .filter((s) => !s.startsWith('.') && isCameraFile(s))
          .map((s) => join(input, s))
      : [input]
    for (const file of files) {
      const result = spawnSync(process.execPath, [process.argv[1], '--one', file], {
        encoding: 'utf8',
        timeout: 600000,
      })
      if (result.status === 0 && result.stdout.trim()) process.stdout.write(result.stdout)
      else
        console.log(
          JSON.stringify({
            file,
            ok: false,
            error: result.error?.message || result.signal || result.stderr.slice(0, 240),
          }),
        )
    }
  }
