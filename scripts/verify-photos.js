// Optional external fixtures. Pass an existing opencv_extra testdata directory
// or a flat directory containing only the listed photographs and transforms.
import '../cli/engine.js'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { loadImage } from '@napi-rs/canvas'
import { surface } from '../core/surface.js'
import { alignmentImage } from '../core/align-features.js'
import { matchImages } from '../core/align-pair.js'
import { alignmentPlan } from '../core/align-plan.js'
import { project } from '../core/projective.js'

const root = process.argv[2]
assert.ok(root, 'Pass opencv_extra/testdata')
const graf = 'cv/detectors_descriptors_evaluation/images_datasets/graf'
function file(dir, name) {
  const full = join(root, dir, name)
  return existsSync(full) ? full : join(root, name)
}
async function image(dir, name) {
  const src = await loadImage(file(dir, name))
  const canvas = surface(src.width, src.height)
  canvas.getContext('2d').drawImage(src, 0, 0)
  return canvas
}
const a = alignmentImage(await image(graf, 'img1.png'))
for (let i = 2; i <= 6; i++) {
  const b = alignmentImage(await image(graf, 'img' + i + '.png'))
  const match = matchImages(a, b)
  assert.ok(match, 'Missing view ' + i)
  const expected = readFileSync(file(graf, 'H1to' + i + 'p.xml'), 'utf8')
    .split('<data>')[1]
    .split('</data>')[0]
    .trim()
    .split(/\s+/)
    .map(Number)
  const offsets = []
  for (let x = 60; x < a.width; x += 80)
    for (let y = 50; y < a.height; y += 80) {
      const [u, v] = project(expected, x, y)
      if (u < 0 || u > b.width || v < 0 || v > b.height) continue
      const [p, q] = project(match.matrix, x, y)
      offsets.push(Math.hypot(u - p, v - q))
    }
  const mean = offsets.reduce((s, v) => s + v, 0) / offsets.length,
    peak = Math.max(...offsets)
  console.log(JSON.stringify({ name: 'graf1-' + i, method: match.model, points: offsets.length, mean, peak }))
  assert.ok(mean < 1.2 && peak < 4, 'Control grid error on view ' + i)
}
for (const [prefix, n, ext = 'jpg'] of [
  ['a', 3, 'png'],
  ['b', 2, 'png'],
  ['budapest', 6],
  ['boat', 6],
  ['prague', 2],
  ['newspaper', 4],
  ['s', 2],
]) {
  const frames = []
  for (let id = 1; id <= n; id++) {
    const name = prefix + id + '.' + ext
    frames.push({ id, name, canvas: await image('stitching', name) })
  }
  const { reference, projection, poses, pairs, median, p90, status } = alignmentPlan(frames)
  assert.equal(poses.length, n)
  assert.ok(pairs.length >= n - 1)
  console.log(
    JSON.stringify({
      name: prefix,
      frames: n,
      reference,
      projection,
      pairs: pairs.length,
      median,
      p90,
      status,
    }),
  )
}
