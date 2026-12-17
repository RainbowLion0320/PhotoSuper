import '../cli/engine.js'
import { createDocument, applyOperation as act, openDocument, saveDocument } from '../core/document.js'
import { processImage } from '../core/component-edit.js'
import { maxSample, sampleType, concatBytes } from '../core/channel-bytes.js'
import { scanPSD } from '../core/preserve.js'
import { modeLayers } from '../core/mode-record.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
export function flatInks(mode, depth, translucent) {
  const bytes = saveDocument(inkCard(mode, depth, depth === 16, 63, 47, translucent))
  const s = scanPSD(bytes)
  return concatBytes([
    bytes.subarray(0, s.layerMask),
    ...modeLayers(bytes, s, () => ({ depth }), translucent, true),
    bytes.subarray(s.composite),
  ])
}
export function inkCard(
  mode = 'CMYK',
  depth = 16,
  psb = false,
  width = 288,
  height = 168,
  translucent = false,
) {
  const d = createDocument(width, height, '#ffffff', { mode, depth, psb })
  const n = mode === 'CMYK' ? 4 : 3,
    max = maxSample(depth),
    Type = sampleType(depth)
  const planes = Array.from({ length: n }, () => new Type(width * height))
  const data = new Type(4 * width * height)
  for (let i = 0; i < width * height; i++) {
    const x = i % width,
      y = Math.floor(i / width)
    for (let k = 0; k < n; k++) {
      const u = (x * 13 + y * 3 + k * 173) % 607
      const v = k === 3 ? (y % 42 < 21 ? 0.72 : 1) : k === 2 ? (x % 72 < 36 ? 0.4 : 0.95) : u / 606
      planes[k][i] = Math.round(max * v)
    }
    data[4 * i + 3] = translucent ? Math.round((max * (i % 11)) / 10) : max
  }
  d.layers[0].canvas = processImage(d, { width, height, data }, planes)
  act(d, { op: 'set', id: 1, name: mode === 'CMYK' ? '四色测试' : 'Lab 测试' })
  return d
}
export function inkChanges(d) {
  const index = d.mode === 'CMYK' ? 3 : 1
  act(d, { op: 'select', kind: 'rectangle', x: 8, y: 18, width: 120, height: 110 })
  act(d, { op: 'component', action: 'invert', index, id: 1 })
  act(d, { op: 'select', kind: 'none' })
  act(d, {
    op: 'fill',
    target: 'component',
    id: 1,
    index,
    color: '#575757',
    selection: { x: 24, y: 36, width: 48, height: 72 },
  })
  act(d, { op: 'channel', action: 'add', name: '分量快照', origin: 'component', index })
  act(d, { op: 'channel', action: 'add', kind: 'spot', name: '独立专色', color: '#c62f21', value: 188 })
  return d
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  mkdirSync('output/playwright', { recursive: true })
  const save = (name, d) =>
    writeFileSync('output/playwright/' + name + '.' + (d.psb ? 'psb' : 'psd'), saveDocument(d))
  for (const mode of ['CMYK', 'Lab'])
    for (const depth of [8, 16]) {
      const key = 'ink-' + mode + '-' + depth
      for (const alpha of [false, true]) {
        const label = key + '-flat' + (alpha ? '-alpha' : '')
        const flat = openDocument(flatInks(mode, depth, alpha))
        save(label, flat)
        act(flat, { op: 'adjustment', kind: 'invert' })
        save(label + '-adjusted', flat)
        act(flat, { op: 'fill', id: 1, color: '#63ed35', selection: { x: 15, y: 13, width: 1, height: 1 } })
        save(label + '-painted', flat)
      }
      const d = inkCard(mode, depth, depth === 16)
      save(key, d)
      const e = inkChanges(openDocument(saveDocument(d)))
      save(key + '-edit', e)
      act(e, { op: 'rotateCanvas', angle: 90 })
      save(key + '-rotated', e)
      if (mode === 'CMYK') {
        const mix = openDocument(saveDocument(e))
        const id = act(mix, {
          op: 'adjustment',
          kind: 'channel mixer',
          settings: { 'cyan.cyan': 0, 'cyan.black': 100, 'black.black': 0, 'black.cyan': 100 },
        })
        save(key + '-mixer', mix)
        act(mix, {
          op: 'editAdjustment',
          kind: 'channel mixer',
          id,
          settings: {
            monochrome: true,
            'gray.cyan': 25,
            'gray.magenta': 0,
            'gray.yellow': 0,
            'gray.black': 75,
            'gray.constant': -5,
          },
        })
        save(key + '-mono', mix)
        act(e, {
          op: 'adjustment',
          kind: 'levels',
          settings: { 'black.midtoneInput': 1.35, 'magenta.highlightOutput': 222 },
        })
        act(e, {
          op: 'adjustment',
          kind: 'curves',
          curves: {
            black: [
              [0, 0],
              [86, 121],
              [255, 255],
            ],
            cyan: [
              [0, 32],
              [255, 247],
            ],
          },
        })
        save(key + '-curves', e)
      } else {
        act(e, { op: 'adjustment', kind: 'levels', settings: { 'lightness.highlightOutput': 204 } })
        act(e, {
          op: 'adjustment',
          kind: 'curves',
          curves: {
            b: [
              [0, 255],
              [255, 0],
            ],
          },
        })
        save(key + '-curves', e)
        act(e, { op: 'adjustment', kind: 'threshold', settings: { level: 114 } })
        save(key + '-threshold', e)
      }
    }
}
