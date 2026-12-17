import { build } from 'esbuild'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { zipSync, strToU8 } from 'fflate'
import '../cli/engine.js'
import { sampleAtn } from './atn-examples.js'
import { parseManifest, fixture } from '../core/interop.js'
import assert from 'node:assert/strict'

const folder = 'validation/photoshop/'
const load = (key) => readFile(folder + key)
const suite = await load('suite.tsv')
const cases = parseManifest(suite.toString('utf8')).entries
const files = { 'Run.jsx': await load('Run.jsx'), 'suite.tsv': suite, 'README.md': await load('README.md') }
files['PhotoSuper.atn'] = await load('PhotoSuper.atn')
assert(files['PhotoSuper.atn'].equals(sampleAtn()), 'ATN validation example changed')
for (const item of cases) {
  const name = 'cases/' + item.file
  const bytes = await load(name)
  assert.deepEqual(fixture(item.file, bytes), item, item.file)
  files[name] = bytes
}
const result = await build({
  entryPoints: ['app/interop.js'],
  bundle: true,
  minify: true,
  write: false,
  legalComments: 'inline',
  target: ['safari16', 'chrome108'],
  format: 'iife',
  platform: 'browser',
  loader: {
    '.wasm': 'binary',
    '.icc': 'binary',
    '.png': 'dataurl',
    '.bin': 'binary',
    '.jsx': 'text',
    '.tsv': 'text',
  },
  mainFields: ['browser', 'main', 'module'],
})
const template = await readFile('app/interop.html', 'utf8')
const css = await readFile('app/interop.css', 'utf8')
const notices = (
  await Promise.all(['LICENSE', 'THIRD_PARTY_NOTICES.txt'].map((f) => readFile(f, 'utf8')))
).join('\n')
const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
const text = template
  .replace('__STYLES__', () => css)
  .replace('__NOTICES__', () => notices.replaceAll('&', '&amp;').replaceAll('<', '&lt;'))
  .replace('__CHECK__', () => js)
await mkdir('build', { recursive: true })
const artifact = strToU8(text)
await writeFile('build/Review.html', artifact)
if (process.argv.includes('--refresh-offline')) await writeFile(folder + 'Review.html', artifact)
files['Review.html'] = artifact
files['PhotoSuper.html'] = await readFile('build/index.html')
if (process.argv.includes('--refresh-offline'))
  await writeFile(folder + 'PhotoSuper.html', files['PhotoSuper.html'])
await writeFile('build/PhotoSuper-Photoshop-Test.zip', zipSync(files, { level: 6 }))
console.log('Offline test kit built with', cases.length, 'synthetic PSD/PSB/TIFF/PDF cases.')
