import '../cli/engine.js'
import { applyOperation as edit, createDocument as create, saveDocument as save } from '../core/document.js'
import { mkdirSync as mkdir, writeFileSync as write } from 'node:fs'
import { join } from 'node:path'

// Black fill and white stroke expose fill alpha and stroke coverage separately.
// Keep overlapping layers in the file to compare raster caches for each contour.
const root = join(process.argv[2], 'input')
mkdir(process.argv[2])
mkdir(root)
const cases = []
function store(d, n) {
  const b = save(d)
  write(join(root, n + '.psd'), b)
  cases.push(n)
}
function edgeProbe(d, name, opts) {
  return edit(d, { op: 'shape', name, color: '#000000', strokeColor: '#ffffff', strokeWidth: 0, ...opts })
}
function flat() {
  const doc = () => create(320, 192, '#855513')
  const oval = { kind: 'ellipse', x: 28, y: 32, width: 252, height: 120 }
  const circle = { ...oval, width: 116, height: 116 }
  const round = { ...oval, kind: 'rectangle', radius: [16, 16, 54, 16] }
  const line = {
    kind: 'path',
    paths: [
      {
        knots: [
          [28, 32],
          [200, 50],
          [225, 176],
          [86, 134],
        ],
      },
    ],
  }
  const ray = {
    kind: 'path',
    paths: [
      {
        knots: [
          [45, 20],
          [85, 60],
          [45, 113],
          [25, 126],
        ],
      },
    ],
  }
  const off = { kind: 'rectangle', x: 31.073, y: 40.772, width: 168.227, height: 80.736 }
  const free = {
    kind: 'path',
    paths: [
      {
        knots: [
          [66, 52, 66, 52, 20, 24],
          [298, 87, 237.33, 55, 234, 5],
          [85, 168, 130, 124, 80, 140],
        ],
      },
    ],
  }
  const star = { kind: 'star', x: 37, y: 27, width: 209, height: 127, sides: 5 }
  const unit = { kind: 'rectangle', x: 28, y: 32, width: 252, height: 120 }
  const shapes = { oval, circle, round, line, ray, off, free, star, unit }
  for (const [key, stroke] of Object.entries({
    fill: {},
    inside: { position: 'inside', strokeWidth: 3 },
    outside: { position: 'outside', strokeWidth: 3 },
    center: { position: 'center', strokeWidth: 3 },
    dash: { position: 'inside', strokeWidth: 3, dashes: [13, 6] },
  })) {
    let d = doc()
    for (let [name, shape] of Object.entries(shapes)) edgeProbe(d, name, { ...shape, ...stroke })
    store(d, 'flat-' + key)
  }
  let d = doc()
  for (let i = 0; i < 15; i++)
    edgeProbe(d, 'sub-' + i, {
      kind: 'rectangle',
      x: 20 + Math.sqrt(2) / 100 + i / 16,
      y: 32 + i / 16,
      width: 124.33,
      height: 78.125,
    })
  store(d, 'flat-sub')
}
flat()
function generateComp() {
  for (let [k, opt] of Object.entries({
    inside: { position: 'inside' },
    outside: { position: 'outside' },
    center: { position: 'center' },
    dash: { position: 'inside', dashes: [13, 6] },
    outer: { position: 'outside', dashes: [13, 6] },
    centered: { position: 'center', dashes: [13, 6] },
  })) {
    const d = create(320, 192, '#624b16')
    for (let operation of ['combine', 'subtract', 'intersect', 'exclude']) {
      let id = edgeProbe(d, operation, {
        kind: 'rectangle',
        x: 38,
        y: 28,
        width: 149,
        height: 96,
        strokeWidth: 5,
        ...opt,
      })
      edit(d, {
        op: 'editShape',
        id,
        kind: 'rectangle',
        append: true,
        operation,
        x: 112,
        y: 72,
        width: 163,
        height: 83,
      })
    }
    for (let [k, t, u] of [
      ['apart', 190, 72],
      ['contained', 60, 45],
      ['coincide', 38, 28],
      ['abutting', 187, 56],
      ['aligned', 110, 28],
    ]) {
      let id = edgeProbe(d, k, {
        kind: 'rectangle',
        x: 38,
        y: 28,
        width: 149,
        height: 96,
        strokeWidth: 5,
        ...opt,
      })
      edit(d, {
        op: 'editShape',
        id,
        kind: 'rectangle',
        append: true,
        operation: 'combine',
        x: t,
        y: u,
        width: 65,
        height: 54,
      })
    }
    for (const name of ['hole', 'double', 'twoholes', 'inverse', 'bow', 'wave']) {
      const prop = { kind: 'rectangle', x: 38, y: 28, width: 212, height: 126 }
      if (name === 'inverse') prop.operation = 'subtract'
      if (name === 'bow') {
        prop.kind = 'path'
        prop.paths = [
          {
            knots: [
              [38, 28],
              [254, 154],
              [254, 28],
              [38, 154],
            ],
          },
        ]
      }
      if (name === 'wave') {
        prop.kind = 'path'
        prop.paths = [
          {
            knots: [
              [38, 28, 38, 28, 75, -10],
              [300, 85, 216, 141, 175, 124],
              [0, 140, 80, 115, 150, 105],
            ],
          },
        ]
      }
      let id = edgeProbe(d, name, { ...prop, strokeWidth: 5, ...opt })
      if (['hole', 'double', 'twoholes'].includes(name)) {
        edit(d, {
          op: 'editShape',
          id,
          kind: 'rectangle',
          append: true,
          operation: 'subtract',
          x: 82,
          y: 51,
          width: 107,
          height: 83,
        })
        if (name === 'double')
          edit(d, {
            op: 'editShape',
            id,
            kind: 'rectangle',
            append: true,
            operation: 'combine',
            x: 100,
            y: 74,
            width: 61,
            height: 41,
          })
        if (name === 'twoholes')
          edit(d, {
            op: 'editShape',
            id,
            kind: 'rectangle',
            append: true,
            operation: 'subtract',
            x: 197,
            y: 84,
            width: 31,
            height: 41,
          })
      }
    }
    store(d, 'compound-' + k)
  }
}
generateComp()
function moreDashes() {
  for (let [k, opt] of Object.entries({
    centered: { position: 'center' },
    dash: { position: 'inside' },
    outer: { position: 'outside' },
    square: { cap: 'square', join: 'bevel' },
    round: { cap: 'round', join: 'round' },
    offset: { dashOffset: 3.25 },
    odds: { dashes: [5, 2, 9] },
    dots: { dashes: [0, 9], cap: 'round' },
  })) {
    let d = create(320, 192, '#184171'),
      base = { strokeWidth: 5, dashes: [13, 6], ...opt }
    const rect = { kind: 'rectangle', x: 38, y: 28, width: 149, height: 96 }
    for (const [name, shape] of Object.entries({
      rect,
      round: { ...rect, radius: 14 },
      oval: { ...rect, kind: 'ellipse' },
      circle: { ...rect, kind: 'ellipse', width: 96 },
      star: { ...rect, kind: 'star' },
      polygon: { ...rect, kind: 'polygon' },
      free: {
        kind: 'path',
        paths: [
          {
            knots: [
              [66, 52, 66, 52, 20, 24],
              [298, 87, 237.33, 55, 234, 5],
              [85, 168, 130, 124, 80, 140],
            ],
          },
        ],
      },
      path: {
        kind: 'path',
        paths: [
          {
            knots: [
              [38, 28],
              [187, 28],
              [187, 124],
              [38, 124],
            ],
          },
        ],
      },
      offset: {
        kind: 'path',
        paths: [
          {
            knots: [
              [187, 124],
              [38, 124],
              [38, 28],
              [187, 28],
            ],
          },
        ],
      },
      reversed: {
        kind: 'path',
        paths: [
          {
            knots: [
              [38, 28],
              [38, 124],
              [187, 124],
              [187, 28],
            ],
          },
        ],
      },
    })) {
      edgeProbe(d, name, { ...shape, ...base })
    }
    store(d, 'cap-' + k)
  }
}
moreDashes()
function makeDot() {
  for (let k of ['inside', 'center', 'outside']) {
    let d = create(340, 204, '#6aa9c4')
    for (let w of [1, 2, 3, 5, 8])
      for (let g of [5, 9, 12, 17]) {
        const dash = [0, g]
        edgeProbe(d, 'dot-' + w + '-' + g, {
          kind: 'rectangle',
          x: 30,
          y: 24,
          width: 266,
          height: 147,
          strokeWidth: w,
          dashes: dash,
          position: k,
          cap: 'round',
        })
      }
    store(d, 'dot-' + k)
  }
}
makeDot()
function thinProbe() {
  for (let key of ['diagonal', 'oval', 'offset', 'grid']) {
    const d = create(160, 130, '#640433')
    let opt =
      key === 'diagonal'
        ? {
            kind: 'path',
            paths: [
              {
                knots: [
                  [18, 37],
                  [122, 10],
                  [109, 97],
                  [37, 105],
                ],
              },
            ],
          }
        : key === 'oval'
          ? { kind: 'ellipse', x: 18, y: 12, width: 110, height: 76 }
          : { kind: 'rectangle', x: key === 'offset' ? 28.25 : 28, y: 22.25, width: 95.34, height: 78.63 }
    edgeProbe(d, 'base', opt)
    for (let w of [0.4, 0.75, 1, 1.2, 1.5, 2, 3, 4])
      for (let v of ['stroke', 'solid', 'trans']) {
        edgeProbe(d, 'edge-' + w + '-' + v, {
          ...opt,
          position: 'center',
          strokeWidth: w,
          fillEnabled: v !== 'stroke',
          strokeOpacity: v === 'trans' ? 0.5 : 1,
        })
      }
    store(d, 'thin-' + key)
  }
}
thinProbe()
write(join(root, 'cases.json'), JSON.stringify(cases))
console.log(cases.length + ' vector raster comparisons')
