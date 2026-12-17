import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { currentVersion, isNewer, readRelease } from '../app/update-feed.js'

test('compare versions numerically and reject ambiguous or unstable tags', () => {
  assert(isNewer('0.1.10', '0.1.9'))
  assert(isNewer('1.0.0', '0.9.11'))
  assert(!isNewer('0.1.8', '0.1.10'))
  assert(!isNewer(currentVersion, currentVersion))
  for (const tag of ['v1.0.0', '1.0', '1.0.1-beta', '1.0.00', '2.0.0.1', '1.0.1?x=2', '../1.0.0', null])
    assert.throws(() => isNewer(tag, '0.1.0'))
})

test('accept only signed stable release summaries for this app, tag and schema', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 3072 })
  const key = publicKey.export({ format: 'jwk' })
  const makeRelease = (override = {}) => {
    const payload = Buffer.from(JSON.stringify({
      schema: 1, product: 'PhotoSuper', version: '1.1.10', notes: ['短说明'],
      html: { size: 5000, sha256: '4'.repeat(64) }, ...override,
    }))
    const signature = sign('sha256', payload, privateKey).toString('base64')
    return { tag_name:'v1.1.10', draft:false, prerelease:false,
      body:'<h1>Untrusted Markdown</h1>\n<!-- photosuper-update:' + payload.toString('base64') + '.' + signature + ' -->' }
  }
  const release = makeRelease()
  const info = await readRelease(release, key)
  assert.deepEqual(info.notes, ['短说明'])
  assert.equal(info.version, '1.1.10')
  await assert.rejects(() => readRelease(release), /验证/)
  for (const change of [{ tag_name: 'v1.1.11' }, { draft: true }, { prerelease: true },
    {body:release.body.replace('update:', 'update:AAAA')}, {body:'missing'}])
    await assert.rejects(() => readRelease({ ...release, ...change }, key))
  for (const invalid of [{product:'AnotherApp'}, {schema:2}, {notes:['']}, {notes:['a'.repeat(181)]},
    {html:{size:0,sha256:'2'.repeat(64)}}, {html:{size:400,sha256:'xx'}}])
    await assert.rejects(() => readRelease(makeRelease(invalid), key))
})

test('ship only a public key and display the current package version', async () => {
  const key = JSON.parse(await readFile('app/update-key.json', 'utf8'))
  assert.deepEqual(Object.keys(key).sort(), ['e','kty','n'])
  assert.equal(Buffer.from(key.n, 'base64url').length, 384)
  assert.equal(key.e, 'AQAB')
  assert.equal(currentVersion, JSON.parse(await readFile('package.json')).version)
  assert((await readFile('mac/Info.plist', 'utf8')).includes('<string>' + currentVersion + '</string>'))
})
