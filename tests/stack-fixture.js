import '../cli/engine.js'
import { stack } from './align-fixture.js'
import { applyOperation as edit, saveDocument, surface } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { stackModes } from '../core/stack-statistics.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const codes = [14, 52, 74, 74, 90, 132, 238]
export function observations(depth = 8, mode = 'RGB', n = codes.length) {
  const layers = codes.slice(0, n).map((v, j) => {
    const ctx = surface(96, 80).getContext('2d')
    ctx.fillStyle = 'rgb(' + [v, 255 - v, 42 + 10 * j].join(',') + ')'
    ctx.fillRect(0, 0, 96, 80)
    if (j !== 1) ctx.clearRect(32, 0, 26, 20)
    ctx.clearRect(90, 0, 6, 80)
    return ctx.canvas
  })
  const doc = stack(
    layers,
    false,
    codes.map((_, i) => 'Exposure ' + (i + 1)),
  )
  if (depth !== 8 || mode !== 'RGB') edit(doc, { op: 'convertMode', mode, depth })
  return doc
}
export function statisticalFixture(mode = 'median', depth = 8, color = 'RGB') {
  const d = observations(depth, color)
  const id = edit(d, { op: 'convertSmart', ids: d.layers.map((l) => l.id), name: 'Observations' })
  edit(d, { op: 'stackMode', mode, id, storage: 'layered' })
  return d
}
export function sharedStackFixture() {
  const d = observations()
  const id = edit(d, { op: 'convertSmart', ids: d.layers.map((l) => l.id), name: 'Shared source' })
  edit(d, { op: 'stackMode', id, mode: 'mean' })
  const top = edit(d, { op: 'duplicate', id })
  edit(d, { op: 'stackMode', id: top, mode: 'maximum' })
  return d
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = 'output/playwright/stack/'
  mkdirSync(folder, { recursive: true })
  const save = (d, label) => {
    const data = saveDocument(d)
    verifySaved(d, data)
    writeFileSync(folder + label + '.psd', data)
  }
  save(observations(), 'source')
  save(sharedStackFixture(), 'shared')
  for (const m of stackModes.slice(1)) save(statisticalFixture(m, 32), m)
  save(statisticalFixture('mean', 16), 'mean-16')
  save(statisticalFixture('median', 8), 'median-8')
}
