// Exercise actual action parsing, layer binding and per-document inference.
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'
import { subjectBall } from './subject-fixture.js'

const root = resolve(process.argv[2] || 'output/subject-batch')
const save = (name, data) => writeFileSync(join(root, name), data)
mkdirSync(join(root, 'edited'), { recursive: true })
const manifest = []
for (const depth of [8, 16, 32])
  for (const psb of [false, true]) {
    const x = psb ? 283 : 149
    const name = 'select-' + depth + '-' + (psb ? 'large' : 'small')
    const file = name + (psb ? '.psb' : '.psd')
    save(file, subjectBall({ x, depth, psb }))
    manifest.push({ x, depth, file, name })
  }
save('cases.json', JSON.stringify(manifest))
save('inputs.csv', ['$input,$name', ...manifest.map(({ file, name }) => [file, name].join(','))].join('\n'))
save(
  'ball.json',
  JSON.stringify({
    version: 1,
    name: '离线主体蒙版',
    steps: [
      { operation: { op: 'select', kind: 'subject', engine: 'offline', merged: true } },
      { operation: { op: 'saveSelection', name: '轮廓' } },
      { operation: { op: 'maskFromSelection', id: '@active' } },
    ],
  }),
)
execFileSync(
  process.execPath,
  [
    resolve('cli/index.js'),
    'batch',
    '--action',
    'ball.json',
    '--format',
    'layered',
    '--data',
    'inputs.csv',
    '-o',
    'results.zip',
  ],
  { cwd: root },
)
const entries = unzipSync(readFileSync(join(root, 'results.zip')))
for (const { file } of manifest) {
  const name = Object.keys(entries).find((k) => k.endsWith(file))
  assert(name, 'Missing ' + file + ' in ' + Object.keys(entries))
  save('edited/' + file, entries[name])
}
console.log('Layered action processed ' + manifest.length + ' PSD/PSB inputs')
