// Only public material leaves the publisher's machine. No API token needed.
import assert from 'node:assert/strict'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
assert.match(version, /^\d+\.\d+\.\d+$/)
const body = (await readFile('docs/releases/' + version + '.md', 'utf8')).replaceAll('\r', '').trim()
assert(body.startsWith('## PhotoSuper ' + version + '\n'))
const notes = body.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2))
assert(notes.length && notes.length <= 8 && notes.every(s => s.length && s.length <= 180))
const manifest = { schema: 1, product: 'PhotoSuper', version, notes }
const sums = (await readFile('build/SHA256SUMS.txt', 'utf8')).trim().split(/\r?\n/).filter(s => !s.endsWith('  PhotoSuper-Update.json'))
assert.equal(sums.length, 4)
for (const [key, name] of Object.entries({
  exe: 'PhotoSuper-Windows-x64.exe', zip: 'PhotoSuper-Windows-x64.zip', html: 'PhotoSuper.html',
})) {
  const bytes = await readFile('build/' + name)
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  assert(sums.includes(sha256 + '  ' + name), 'Rebuild and verify ' + name)
  manifest[key] = { size: bytes.length, sha256 }
}
const bytes = Buffer.from(JSON.stringify(manifest))
const payload = bytes.toString('base64')
const signed = spawnSync('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-NoLogo', '-File', 'windows/updates/sign.ps1',
], { input: payload + '\n', encoding: 'utf8', windowsHide: true })
if (signed.error) throw signed.error
assert.equal(signed.status, 0, signed.stderr)
const signature = signed.stdout.trim()
const key = createPublicKey({ key: JSON.parse(await readFile('app/update-key.json', 'utf8')), format: 'jwk' })
assert(verify('sha256', bytes, key, Buffer.from(signature, 'base64')))
const envelope = JSON.stringify({ payload, signature }) + '\n'
const name = 'PhotoSuper-Update.json'
await writeFile('build/' + name, envelope)
// One public API request retrieves both the release and its signed summary.
// The companion asset works when the API rate limit is reached.
await writeFile('build/release.md', body + '\n\n<!-- photosuper-update:' + payload + '.' + signature + ' -->\n')
sums.push(createHash('sha256').update(envelope).digest('hex') + '  ' + name)
await writeFile('build/SHA256SUMS.txt', sums.join('\n') + '\n')
console.log('Verified signed PhotoSuper update', version, '·', name)
