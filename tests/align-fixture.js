import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import {
  imageDocument,
  applyOperation as edit,
  saveDocument,
  openDocument,
  surface,
  renderDocument,
} from '../core/document.js'
import { verifySaved } from '../core/audit.js'

export const origins = [
  [0, 0],
  [128, 24],
  [256, 4],
]
export function chart() {
  const scene = surface(640, 280)
  const c = scene.getContext('2d')
  const grad = c.createLinearGradient(0, 0, 560, 285)
  grad.addColorStop(0, '#264263')
  grad.addColorStop(0.6, '#1d2438')
  grad.addColorStop(1, '#4d3866')
  c.fillStyle = grad
  c.fillRect(0, 0, 640, 280)
  let seed = 1240
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const colors = ['#c49568', '#7bcfbd', '#b3c359', '#497599', '#697bb1', '#dda4a2', '#9895b8', '#e0dbce']
  for (let j = 0; j < 580; j++) {
    const x = 640 * rand(),
      y = 280 * rand(),
      size = rand() ** 3 * 24 + 1
    c.save()
    c.translate(x, y)
    c.rotate(rand() * Math.PI * 2)
    c.fillStyle = colors[Math.floor(rand() * colors.length)]
    if (j % 3 === 0) c.fillRect(-size / 2, -size * 0.7, size, size * 1.4)
    else {
      c.beginPath()
      c.arc(0, 0, size * 0.7, 0, Math.PI * 2)
      c.fill()
    }
    if (size > 10) {
      c.fillStyle = '#302f42'
      c.fillRect(-size * 0.32, -1, size * 0.64, 2)
      if (j % 2) c.fillRect(-1, -size * 0.32, 2, size * 0.64)
    }
    c.restore()
  }
  return scene
}
export function stack(chips, smart = false, names = ['West', 'Center', 'East']) {
  const d = imageDocument(chips[0], names[0])
  for (let i = 0; i < chips.length; i++) {
    const id =
      i === 0 ? d.layers[0].id : edit(d, { op: 'image', name: names[i], canvas: chips[i], x: 0, y: 0 })
    if (smart) edit(d, { op: 'convertSmart', id })
  }
  return d
}
export function alignFixture(smart = false, darken = true) {
  const src = chart()
  return stack(
    origins.map(([x, y], i) => {
      const ctx = surface(384, 236).getContext('2d')
      ctx.drawImage(src, -x, -y)
      if (darken && i !== 0) {
        ctx.fillStyle = i === 1 ? 'rgba(0,0,0,.18)' : 'rgba(0,0,0,.09)'
        ctx.fillRect(0, 0, 384, 236)
      }
      return ctx.canvas
    }),
    smart,
  )
}
export function focusFixture(smart = false) {
  const frames = [0, 1].map((j) => {
    const ctx = surface(320, 160).getContext('2d')
    ctx.fillStyle = j === 0 ? '#65653a' : '#386565'
    ctx.fillRect(0, 0, 320, 160)
    ctx.fillStyle = j === 0 ? '#e4bf92' : '#80dbfb'
    for (let y = 0; y < 160; y += 4)
      for (let x = j * 160; x < j * 160 + 160; x += 4) if ((x + y) % 8) ctx.fillRect(x, y, 4, 4)
    return ctx.canvas
  })
  return stack(frames, smart, ['Front', 'Back'])
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dir = 'output/playwright/'
  mkdirSync(dir, { recursive: true })
  const save = (d, name) => {
    const bytes = saveDocument(d)
    writeFileSync(dir + 'align-' + name + '.psd', bytes)
    verifySaved(d, bytes)
    return openDocument(bytes)
  }
  const s = save(alignFixture(true), 'smart')
  const p = save(alignFixture(), 'source')
  const f = save(focusFixture(), 'focus')
  const ids = (d) => d.layers.map((l) => l.id)
  for (const [d, projection] of [
    [p, 'auto'],
    [s, 'cylindrical'],
  ]) {
    const session = {},
      selected = ids(d)
    edit(d, { op: 'autoAlign', ids: selected, projection, reference: selected[1], extent: 'bounds' }, session)
    edit(d, { op: 'autoBlend', ids: selected, method: 'panorama', reference: selected[0] }, session)
    save(d, projection)
    console.log(
      projection,
      d.width,
      d.height,
      session.alignment.projection,
      session.alignment.p90,
      session.blending.layers.map((l) => l.gains),
    )
  }
  const selected = ids(f)
  edit(f, { op: 'mask', id: selected[0], x: 0, y: 4, width: 320, height: 150 })
  edit(f, { op: 'autoBlend', ids: selected, method: 'focus' })
  save(f, 'stack')
  writeFileSync(dir + 'align-stack.png', renderDocument(f).toBuffer('image/png'))
}
