import '../cli/engine.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { applyOperation, createDocument, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'
import { rebuild } from './shape-redraw.js'

// An inside stroke can fold at several places within one circular corner.
// Test both caps, a complete bend between lines, short isolated strokes
// and a repeated pattern whose start is just off the tangent.
export function corners(r, suite, filter = () => true) {
  const d = createDocument(128, 128, '#030708')
  function add(kind, t, a, length, start, space = 4096) {
    if (!filter(kind, t, a)) return
    applyOperation(d, {
      op: 'shape',
      kind: 'rectangle',
      x: 10.25,
      y: 10.125,
      width: 2 * r + 47,
      height: 2 * r + 51,
      radius: r,
      fillEnabled: false,
      color: '#000000',
      strokeColor: '#ffffff',
      strokeWidth: t,
      position: 'inside',
      dashes: [length, space],
      dashOffset: -start,
      name: [kind, t, a].join('-'),
    })
  }
  const widths =
    suite === 'range'
      ? new Set([
          r * 0.5,
          r * 0.8,
          r * 0.94,
          r * 0.96,
          r - 0.1,
          r - 0.05,
          r,
          r + 0.08,
          r + 0.25,
          r * 1.05,
          r * 1.2,
          r * 1.5,
          r * 2,
          r * 3,
        ])
      : [r - 0.15, r - 0.04, r, r + 0.03, r + 0.17]
  for (const t of widths) {
    if (t >= r + 15) continue
    if (suite === 'cross') {
      const q = 1.57097957 * r
      for (const a of [0, 0.1, 0.25, 0.5, 0.75]) {
        add('arc', t, a, (1 - a) * q, 47 + 0.5 * a * q)
        add('mid', t, a, q + 10 + a * 12, 38)
        add('flat', t, a, 0.22 * q, 47 + a * q)
      }
    } else {
      for (const a of suite === 'caps' ? [0, 0.15, 0.31, 0.41, 0.5, 0.68, 0.86] : [0.16, 0.55]) {
        const len = 9 + (1 - a) * r * 1.57098
        add('in', t, a, len, 38)
        add('out', t, a, len, 47 + a * r * 1.57098)
        if (suite === 'range') {
          add('mid', t, a, 21 + r * 1.57098, 38)
          add('repeat', t, a, 7, -a, 4)
        }
      }
    }
  }
  return d
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.argv[2]
  if (process.argv.includes('--redraw')) rebuild(root)
  else {
    mkdirSync(root)
    const dir = join(root, 'input')
    mkdirSync(dir)
    const names = []
    for (const [suite, radii] of [
      ['caps', [1, 2, 3, 4, 5, 8, 12, 16, 24]],
      ['cross', [2, 4, 8, 12, 16, 24, 32]],
      ['range', [2, 3, 4, 6, 8, 12, 20, 32]],
    ]) {
      for (const r of radii) {
        const name = suite + '-' + r
        const d = corners(r, suite)
        const bytes = saveDocument(d)
        verifySaved(d, bytes)
        writeFileSync(join(dir, name + '.psd'), bytes, { flag: 'wx' })
        names.push(name)
      }
    }
    writeFileSync(join(dir, 'cases.json'), JSON.stringify(names))
  }
}
