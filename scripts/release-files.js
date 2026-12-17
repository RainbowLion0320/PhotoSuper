// Assemble only verified files. Leave logs and local test results out of releases.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'

const read = (name) => readFile('build/' + name)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const editor = await read('index.html')
const checksums = []
function record(name, bytes) {
  const row = sha(bytes) + '  ' + name
  checksums.push(row)
  return row
}

const verified = JSON.parse(await read('installer/verified.json'))
assert.equal(verified.version, JSON.parse(await readFile('package.json')).version, 'Verify the current setup before release')
for (const ext of ['exe', 'zip']) {
  const name = 'PhotoSuper-Windows-x64.' + ext
  const bytes = await read(name)
  assert.equal((await read(name + '.sha256')).toString().trim(), record(name, bytes), name)
  assert.equal(sha(bytes), verified[ext], 'Run npm run win:verify-msi on the new EXE and ZIP')
  if (ext === 'exe') {
    assert.equal(bytes.subarray(0, 2).toString(), 'MZ', name)
    continue
  }
  const portable = unzipSync(bytes)
  const exe = Buffer.from(portable['PhotoSuper/PhotoSuper.exe'])
  assert(exe.includes(editor), 'Rebuild Windows with the current editor')
  assert(!exe.includes(Buffer.from(process.cwd(), 'utf8')), 'Local path in executable')
  for (const filename of ['LICENSE.txt', 'THIRD_PARTY_NOTICES.txt', 'WebView2-LICENSE.txt', 'WebView2-NOTICE.txt'])
    assert(portable['PhotoSuper/' + filename]?.length, filename)
}

const kitName = 'PhotoSuper-Photoshop-Test.zip'
const kitBytes = await read(kitName)
const kit = unzipSync(kitBytes)
const manifest = await readFile('validation/photoshop/suite.tsv', 'utf8')
const cases = manifest.trim().split(/\r?\n/).slice(2).map((line) => 'cases/' + line.split('\t')[0])
const sources = ['Run.jsx', 'suite.tsv', 'README.md', 'PhotoSuper.atn', ...cases]
const expected = [...sources, 'Review.html', 'PhotoSuper.html']
assert.deepEqual(Object.keys(kit).sort(), expected.sort(), 'Unexpected Photoshop test files')
for (const name of sources)
  assert((await readFile('validation/photoshop/' + name)).equals(kit[name]), 'Rebuild kit for ' + name)
assert((await read('Review.html')).equals(kit['Review.html']), 'Review page changed')
assert(editor.equals(kit['PhotoSuper.html']), 'Rebuild kit with the current editor')
record(kitName, kitBytes)
record('PhotoSuper.html', editor)
await writeFile('build/PhotoSuper.html', editor)
await writeFile('build/SHA256SUMS.txt', checksums.join('\n') + '\n')
console.log(checksums.join('\n'))
