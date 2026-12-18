import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createDocument, applyOperation, saveDocument } from '../core/document.js'
import { attachData } from '../core/precision.js'
import { verifySaved } from '../core/audit.js'
const px = (value) => ({ value, units: 'Pixels' })
const contour = {
  name: 'Linear',
  curve: [
    { x: 0, y: 0 },
    { x: 255, y: 255 },
  ],
}
const shadow = {
  enabled: true,
  present: true,
  showInDialog: true,
  blendMode: 'normal',
  opacity: 0.75,
  useGlobalLight: false,
  angle: 120,
  distance: px(6),
  choke: px(0),
  size: px(8),
  noise: 0,
  antialiased: false,
  contour,
  layerConceals: true,
  color: { r: 200, g: 0, b: 0 },
}
// Independent alpha ramp, multiple shadows in both orders, and a child
// whose own shadow changes the silhouette available to its parent.
function card(kind, alpha, fill, opacity) {
  const width = 192,
    height = 128
  const d = createDocument(width, height, '#00c1dc')
  const cover = (canvas, run) => {
    const ctx = canvas.getContext('2d'),
      w = canvas.width,
      h = canvas.height,
      image = ctx.createImageData(w, h)
    for (let i = 0; i < w * h; i++) {
      const x = i % w,
        y = Math.floor(i / w)
      image.data.set(run(x, y), i * 4)
    }
    ctx.putImageData(image, 0, 0)
    attachData(canvas, image)
  }
  if (alpha) cover(d.layers[0].canvas, (x, y) => [19, 90, 178, (x + 3 * y) & 255])
  const grouped = kind.startsWith('group')
  let ids = []
  if (grouped)
    ids.push(applyOperation(d, { op: 'rect', x: 18, y: 15, width: 40, height: 40, color: '#ffff00' }))
  let id = applyOperation(d, {
    op: 'rect',
    x: 42,
    y: 39,
    width: grouped ? 40 : 129,
    height: grouped ? 40 : 67,
    color: '#00ff00',
  })
  let l = d.layers.at(-1)
  if (!grouped) cover(l.canvas, (x, y) => [195, 165, 90, (x + Math.floor(y / 9) * 35) & 255])
  const secondary = {
    ...shadow,
    blendMode: 'multiply',
    angle: -20,
    opacity: 0.61,
    distance: px(9),
    color: { r: 44, g: 129, b: 199 },
  }
  if (grouped) {
    if (kind === 'group-dual' || kind === 'group-small')
      l.effects = {
        scale: 1,
        dropShadow: [
          kind === 'group-small'
            ? { ...shadow, size: px(4), distance: px(3), color: { r: 0, g: 0, b: 160 } }
            : shadow,
        ],
      }
    applyOperation(d, { op: 'set', id, opacity: 128 / 255 })
    ids.push(id)
    id = applyOperation(d, { op: 'group', ids, name: 'Group' })
    l = d.layers.at(-1)
  }
  const drops =
    kind === 'open'
      ? [{ ...shadow, layerConceals: false }]
      : kind === 'multi'
        ? [shadow, secondary]
        : kind === 'mixed'
          ? [shadow, { ...secondary, layerConceals: false }]
          : kind === 'front'
            ? [{ ...shadow, layerConceals: false }, secondary]
            : kind === 'mul'
              ? [secondary]
              : [shadow]
  l.effects = { scale: 1, dropShadow: drops }
  applyOperation(d, {
    op: 'set',
    id,
    blendMode: kind === 'screen' ? 'screen' : 'normal',
    fillOpacity: fill / 255,
    opacity: opacity / 255,
  })
  return d
}
export function* shadowCards() {
  for (const kind of [
    'closed',
    'open',
    'mul',
    'multi',
    'mixed',
    'front',
    'screen',
    'group',
    'group-dual',
    'group-small',
  ])
    for (const alpha of [false, true]) {
      for (const [i, args] of [
        [255, 255],
        [128, 255],
        [0, 255],
        [149, 120],
        [255, 128],
      ].entries()) {
        const file = [kind, Number(alpha), i].join('-') + '.psd'
        yield [{ file, kind, alpha, args }, card(kind, alpha, ...args)]
      }
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = join(process.argv[2], 'input')
  mkdirSync(process.argv[2])
  mkdirSync(dir)
  const cases = []
  for (let [row, d] of shadowCards()) {
    const buf = saveDocument(d)
    verifySaved(d, buf)
    writeFileSync(join(dir, row.file), buf, { flag: 'wx' })
    cases.push(row)
  }
  writeFileSync(join(dir, 'cases.json'), JSON.stringify(cases))
}
