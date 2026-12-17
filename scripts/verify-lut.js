// Files are supplied locally. Do not fetch or redistribute reference LUTs.
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { readLookup, lookupFormats } from '../core/lut.js'

const root = process.argv[2]
const points = []
let seed = 123
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
for (let i = 0; i < 1024; i++) {
  const v = i / 1023
  if (i < 8) points.push([i & 1, (i >> 1) & 1, (i >> 2) & 1])
  else if (i < 256) points.push([v * 4, v * 4, v * 4])
  else if (i < 768) points.push([random(), random(), random()])
  else points.push([random() * 3 - 1, random() * 3 - 1, random() * 3 - 1])
}
for (const p of points) for (let i = 0; i < 3; i++) p[i] = Math.fround(p[i])
const as64 = (values) => Buffer.from(Float32Array.from(values).buffer).toString('base64')
console.log(JSON.stringify({ rgb: as64(points.flat()) }))
for (const name of readdirSync(root).sort()) {
  if (
    !lookupFormats.includes(name.split('.').at(-1)?.toLowerCase()) ||
    /\.ic[cm]$/i.test(name) ||
    name.startsWith('.')
  )
    continue
  const file = resolve(root, name),
    bytes = readFileSync(file)
  for (const interpolation of ['linear', 'tetrahedral']) {
    try {
      const first = readLookup(bytes, name, { interpolation })
      if (interpolation !== 'linear' && !first.shape) continue
      const entries = first.titles?.length || 1
      for (let index = 0; index < entries; index++) {
        const { apply } = index ? readLookup(bytes, name, { index }) : first
        const rgb = []
        for (const p of points) {
          const out = [0, 0, 0]
          apply(out, ...p)
          rgb.push(...out)
        }
        console.log(JSON.stringify({ file, interpolation, index, rgb: as64(rgb) }))
      }
    } catch (e) {
      console.log(JSON.stringify({ file, interpolation, index: 0, error: e.message }))
      break
    }
  }
}
