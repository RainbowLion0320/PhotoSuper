// Explicit fixture refresh. By default build separate, portable copies.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { designs, generate } from './interop-cases.js'
import { manifest, fixture } from '../core/interop.js'

const root = process.argv[2] || 'build/interop-generated'
mkdirSync(join(root, 'cases'), { recursive: true })
const entries = []
for (const args of designs) {
  const { name, bytes } = await generate(...args)
  entries.push(fixture(name, bytes))
  writeFileSync(join(root, 'cases', name), bytes, { flag: 'wx' })
}
writeFileSync(join(root, 'suite.tsv'), manifest(entries), { flag: 'wx' })
console.log(
  entries.length,
  'fixtures ·',
  entries.reduce((n, e) => n + e.length, 0),
  'bytes',
)
