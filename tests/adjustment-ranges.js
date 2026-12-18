// Independent Photoshop fixture suite for the two adjustment panels.
// Include hard and feathered boundaries, near neutrals and full-ink plates.
import '../cli/engine.js'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'
import {
  surface,
  imageDocument,
  createDocument as create,
  applyOperation as edit,
  saveDocument as save,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { attachData } from '../core/precision.js'
import { processImage } from '../core/component-edit.js'

const folder = join(process.argv[2], 'input')
mkdir(process.argv[2])
mkdir(folder)
const cases = []
function put(name, d, settings) {
  const psb = d.depth === 16
  d.psb = psb
  const file = 'edge-' + d.mode.toLowerCase() + '-' + d.depth + '-' + name + (psb ? '.psb' : '.psd')
  const kind = settings.mode ? 'selective color' : 'hue/saturation'
  const id = edit(d, { op: 'adjustment', kind, name: 'Target' })
  d = verifySaved(d, save(d))
  edit(d, { op: 'editAdjustment', id, kind, settings })
  const bytes = save(d)
  verifySaved(d, bytes)
  write(join(folder, file), bytes)
  cases.push({ file, mode: d.mode, depth: d.depth, kind, settings })
}
function rgbSeries(depth) {
  let n = 6573
  const rand = () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) >>> 24
  function ramp() {
    let cv = surface(256, 256),
      g = cv.getContext('2d'),
      im = g.createImageData(256, 256),
      p = im.data
    for (let y = 0; y < 256; y++)
      for (let x = 0; x < 256; x++) {
        let v =
          y < 96
            ? [rand(), rand(), rand()]
            : y < 160
              ? [x, (y * 4) % 256, 0]
              : y < 192
                ? [255, x, (y - 160) * 8]
                : y < 224
                  ? [x, Math.min(255, x + (y - 192)), x]
                  : y < 240
                    ? [x, (y - 224) * 17, 255]
                    : y < 252
                      ? [255, x, y - 240]
                      : y === 252
                        ? [x, x, x]
                        : y === 253
                          ? [x, 0, 0]
                          : y === 254
                            ? [0, x, 255]
                            : [x, 255 - x, x]
        p.set([...v, 255], 4 * (x + 256 * y))
      }
    g.putImageData(im, 0, 0)
    if (depth > 8)
      attachData(cv, {
        width: 256,
        height: 256,
        data: depth === 16 ? Uint16Array.from(p, (v) => v * 257) : Float32Array.from(p, (v) => v / 255),
      })
    return cv
  }
  const rgb = ramp()
  function overlap(control, first, second, last) {
    const settings = {}
    for (const [zone, amount, a, b, c, d] of [
      ['reds', first, 72, 105, 141, 185],
      ['yellows', second, 50, 93, 136, 162],
      ['greens', last, 28, 78, 130, 208],
    ]) {
      settings[zone + '.' + control] = amount
      for (const [key, value] of Object.entries({ a, b, c, d })) settings[zone + '.' + key] = value
    }
    return settings
  }
  const values = {
    overlaplight: overlap('lightness', 90, 79, -34),
    overlapdark: overlap('lightness', -89, -90, 51),
    overlapsat: overlap('saturation', -95, -82, 29),
    gradstack: {
      'master.hue': 57,
      'master.lightness': -19,
      'master.saturation': -42,
      'yellows.hue': -120,
      'greens.hue': 49,
      'reds.lightness': -50,
      'reds.saturation': 64,
      'yellows.saturation': -69,
      'yellows.lightness': 53,
      'greens.lightness': -34,
    },
    cross: {
      'reds.hue': -157,
      'reds.lightness': -43,
      'greens.lightness': 69,
      'cyans.saturation': 82,
      'greens.saturation': 46,
      'reds.saturation': -62,
      'reds.c': 100,
      'reds.d': 204,
      'cyans.a': 110,
      'cyans.b': 141,
      'blues.hue': 69,
      'magentas.saturation': 51,
    },
    narrow: { 'reds.a': 330, 'reds.b': 330, 'reds.c': 23, 'reds.d': 23, 'reds.hue': -80 },
    satmix: {
      'master.saturation': 47,
      'greens.saturation': 29,
      'magentas.saturation': -35,
      'blues.saturation': 44,
    },
    colorzero: { colorize: true, 'colorization.hue': 218, 'colorization.saturation': 0 },
    full: { colorize: true, 'colorization.hue': 271, 'colorization.saturation': 100 },
    plain: { 'master.hue': 0 },
    h1: { 'master.hue': 1 },
    h30: { 'master.hue': 30 },
    h60: { 'master.hue': 60 },
    h179: { 'master.hue': 179 },
    hn64: { 'master.hue': -64 },
    sp25: { 'master.saturation': 25 },
    sn36: { 'master.saturation': -36 },
    sp74: { 'master.saturation': 74 },
    sp100: { 'master.saturation': 100 },
    sn100: { 'master.saturation': -100 },
    lp13: { 'master.lightness': 13 },
    ln57: { 'master.lightness': -57 },
    master: { 'master.lightness': 15, 'master.saturation': 42, 'master.hue': -23 },
    master2: { 'master.lightness': -32, 'master.saturation': -55, 'master.hue': 114 },
    redh30: { 'reds.hue': 30 },
    redh180: { 'reds.hue': 180 },
    redl60: { 'reds.lightness': 60 },
    redsn36: { 'reds.saturation': -36 },
    redsp75: { 'reds.saturation': 75 },
    reds: {
      'reds.hue': 29,
      'reds.saturation': -36,
      'reds.a': 318,
      'reds.b': 353,
      'reds.c': 16,
      'reds.d': 49,
    },
    green: { 'greens.hue': 55, 'greens.saturation': 33, 'greens.lightness': -12 },
    cyan: {
      'cyans.a': 121,
      'cyans.b': 151,
      'cyans.c': 164,
      'cyans.d': 194,
      'cyans.hue': 18,
      'cyans.saturation': -34,
      'cyans.lightness': 13,
    },
    colorize: {
      colorize: true,
      'colorization.hue': 273,
      'colorization.saturation': 31,
      'colorization.lightness': 15,
    },
    colorize2: {
      colorize: true,
      'colorization.hue': 71,
      'colorization.saturation': 90,
      'colorization.lightness': -22,
    },
    colorize3: { colorize: true, 'colorization.hue': 331, 'colorization.saturation': 75 },
    combo: {
      'master.saturation': 50,
      'reds.saturation': -80,
      'reds.hue': -15,
      'master.lightness': -5,
      'greens.lightness': 49,
      'greens.saturation': 23,
      'cyans.hue': 35,
    },
    sel1: { mode: 'absolute', 'neutrals.k': -17, 'reds.c': 11 },
    sel2: {
      mode: 'absolute',
      'neutrals.k': 21,
      'reds.c': -52,
      'whites.c': 35,
      'blacks.y': -24,
      'cyans.y': 66,
      'blues.k': -20,
      'greens.c': 75,
    },
    sel3: {
      mode: 'relative',
      'neutrals.k': 15,
      'blues.m': -25,
      'reds.y': 33,
      'greens.c': -14,
      'blacks.m': 34,
    },
    sel4: {
      mode: 'relative',
      'reds.c': -55,
      'reds.k': 32,
      'neutrals.m': -52,
      'neutrals.k': -34,
      'blues.m': -56,
      'blues.k': 60,
    },
    sel5: { mode: 'absolute', 'neutrals.c': 32, 'neutrals.k': -55, 'blues.y': 35, 'blues.k': -41 },
  }

  for (const [name, settings] of Object.entries(values)) {
    const d = imageDocument(rgb)
    d.depth = depth
    put(name, d, settings)
  }
}
function inkTarget(depth = 8, mode = 'CMYK') {
  const width = 256,
    height = 144
  const d = create(width, height, '#ffffff', { mode, depth })
  const m = depth === 8 ? 255 : 65535,
    wrap = depth === 8 ? Uint8Array : Uint16Array
  const data = new wrap(width * height * 4)
  const planes = Array.from({ length: mode === 'CMYK' ? 4 : 3 }, () => new wrap(width * height))
  let v = 101
  function rnd() {
    return (v = (Math.imul(1664525, v) + 1013904223) >>> 0) >>> 24
  }
  for (let i = 0; i < width * height; i++) {
    let x = i % width,
      y = i >> 8
    const levels =
      y < 64
        ? [rnd(), rnd(), rnd(), rnd()]
        : y < 96
          ? [x, ((y - 64) % 8) * 36, 128, [0, 60, 128, 255][(y - 64) >> 3]]
          : [
              [x, x, x],
              [255, 0, 0],
              [x, 0, 0],
              [255, x, 0],
              [x, x, 0],
              [0, 255, 255],
              [0, x, x],
              [0, 0, x],
              [255, 255, 255],
              [0, 0, 0],
              [120, 160, 200],
              [10, 110, 30],
            ][(y - 96) % 12].concat(y < 108 ? 255 : y < 120 ? 128 : y < 132 ? 0 : x)
    for (let j = 0; j < planes.length; j++) planes[j][i] = (levels[j] * m) / 255
    data[i * 4 + 3] = m
  }
  d.layers[0].canvas = processImage(d, { width, height, data }, planes)
  return d
}
const adjs = {
  scale: { mode: 'absolute', 'neutrals.c': 100, 'whites.c': 100, 'blacks.c': 100 },
  zero: {
    colorize: true,
    'colorization.hue': 156,
    'colorization.saturation': 73,
    'colorization.lightness': 0,
  },
  mono: { colorize: true, 'colorization.hue': 76, 'colorization.saturation': 0, 'colorization.lightness': 0 },
  rich: {
    colorize: true,
    'colorization.hue': 280,
    'colorization.saturation': 90,
    'colorization.lightness': -14,
  },
  ss: {
    colorize: true,
    'colorization.hue': 180,
    'colorization.saturation': 100,
    'colorization.lightness': 0,
  },
  blank: { mode: 'absolute' },
  ra: { mode: 'absolute', 'reds.c': 50 },
  rr: { mode: 'relative', 'reds.c': 50 },
  rn: { mode: 'relative', 'reds.c': -50 },
  rk: { mode: 'absolute', 'reds.k': 45 },
  ba: { mode: 'absolute', 'blacks.c': 50 },
  wa: { mode: 'absolute', 'whites.c': 50 },
  na: { mode: 'absolute', 'neutrals.c': 50 },
  nk: { mode: 'absolute', 'neutrals.k': -60 },
  nr: { mode: 'relative', 'neutrals.c': -70 },
  ma: {
    mode: 'absolute',
    'reds.c': 30,
    'reds.k': 23,
    'yellows.m': 29,
    'blues.c': -40,
    'cyans.k': -88,
    'greens.c': 32,
    'greens.k': -67,
    'neutrals.c': 34,
    'neutrals.m': -85,
    'blacks.k': -41,
    'whites.y': 74,
  },
  mr: {
    mode: 'relative',
    'reds.m': -55,
    'reds.k': 85,
    'blues.c': -65,
    'cyans.y': 75,
    'greens.c': 56,
    'greens.m': 54,
    'neutrals.k': -65,
    'neutrals.y': 13,
    'whites.c': 82,
    'blacks.k': -12,
  },
  tone: { 'master.hue': 31, 'master.lightness': -15, 'master.saturation': 42 },
  tint: {
    colorize: true,
    'colorization.hue': 32,
    'colorization.saturation': 56,
    'colorization.lightness': 15,
  },
  hue: { 'reds.hue': -72, 'reds.lightness': 19, 'reds.saturation': -16, 'cyans.hue': 45, 'blues.hue': 59 },
}

for (const depth of [8, 16, 32]) {
  rgbSeries(depth)
  if (depth !== 32) for (const [k, settings] of Object.entries(adjs)) put(k, inkTarget(depth), settings)
}
write(join(folder, 'cases.json'), JSON.stringify(cases, null, 2))
console.log(cases.length + ' layered color comparisons')
