import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, unlinkSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute } from '../cli/engine.js'
import { Workspace } from '../cli/files.js'
import { profileArgs, proofOptions } from '../cli/profiles.js'
import { saveDocument, createDocument, applyOperation } from '../core/document.js'
import { scanPSD } from '../core/preserve.js'
import { resources, replaceResources, view } from '../core/resources.js'
import { profileOf } from '../core/color-profile.js'
import { profileFromFile, referenceProfile } from '../core/profile-reference.js'

function make(psb = false) {
  const d = createDocument(28, 12, '#20c410', { psb })
  applyOperation(d, { op: 'colorProfile', action: 'assign', profile: 'display-p3' })
  return saveDocument(d)
}
function source(bytes) {
  return { size: bytes.length, read: (pos, n) => bytes.subarray(pos, pos + n) }
}
test('ICC sampling is bounded even with a sparse 6 GiB PSB and a 3 GiB unrelated resource', async () => {
  const head = Buffer.from(make(true))
  const scan = scanPSD(head)
  const color = resources(head, scan).find((r) => r.id === 1039)
  const tag = head.subarray(color.start, color.end)
  const padding = 3 * 2 ** 30,
    total = padding + 12 + tag.length,
    start = scan.resources
  let prefix = Buffer.alloc(start + 16)
  head.copy(prefix, 0, 0, start)
  prefix.writeUInt32BE(total, start)
  prefix.write('8BIM', start + 4)
  prefix.writeUInt16BE(1080, start + 8)
  prefix.writeUInt32BE(padding, start + 12)
  const offset = prefix.length + padding
  let requested = 0
  const large = {
    size: 6 * 2 ** 30,
    read(pos, length) {
      requested += length
      const data = Buffer.alloc(length)
      if (pos < prefix.length) prefix.copy(data, 0, pos)
      else {
        assert.ok(pos >= offset)
        tag.copy(data, 0, pos - offset)
      }
      return data
    },
  }
  assert.equal((await referenceProfile(large)).id, 'display-p3')
  assert.ok(requested < 32768)
  for (const name of ['photo.psd', 'photo.PSB', 'ref.PDD', 'ref.PSDT']) {
    const blob = new Blob([make(/psb/i.test(name))])
    blob.name = name
    assert.equal((await profileFromFile(blob)).id, 'display-p3')
  }
})
test('ICC references reject conflicting flags, malformed records, truncated reads and color mode mismatches', async () => {
  const data = make(),
    scan = scanPSD(data)
  const alter = (...rows) => source(replaceResources(data, scan, new Map(rows)))
  await assert.rejects(referenceProfile(alter([1039, null])), /没有嵌入/)
  await assert.rejects(referenceProfile(alter([1041, Uint8Array.of(1)])), /不进行色彩管理/)
  await assert.rejects(referenceProfile(alter([1039, profileOf('sgray').bytes])), /不匹配/)
  await assert.rejects(referenceProfile({ ...source(data), read: () => data.slice(0, 1) }), /发生变化/)
  let broken = data.slice()
  view(broken).setUint32(scan.resources, 0xfffffff0)
  await assert.rejects(referenceProfile(source(broken)), /不完整/)
  broken = data.slice()
  const tag = resources(broken, scan).find((r) => r.id === 1039)
  view(broken).setUint32(tag.size, 0xffffffff)
  await assert.rejects(referenceProfile(source(broken)), /不完整/)
  const raw = data.slice(scan.resources + 4, scan.layerMask)
  const twice = Buffer.concat([data.slice(0, scan.resources + 4), raw, raw])
  view(twice).setUint32(scan.resources, raw.length * 2)
  await assert.rejects(referenceProfile(source(twice)), /重复/)
})
test('profileFile, proof and profile export accept PSD references under the CLI or MCP project root', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'profile-'))
  const file = join(folder, 'reference.psdt'),
    target = join(folder, 'extracted.icc')
  writeFileSync(file, make())
  t.after(() => {
    for (const p of [file, target])
      try {
        unlinkSync(p)
      } catch {}
    rmdirSync(folder)
  })
  const w = new Workspace(folder)
  const { profileData } = await profileArgs(w, {
    op: 'colorProfile',
    action: 'assign',
    profileFile: 'reference.psdt',
  })
  assert.deepEqual(profileData, profileOf('display-p3').bytes)
  const proof = await proofOptions(w, { proof: 'reference.psdt' })
  assert.equal(proof.profile.id, 'display-p3')
  const { result } = await execute('profiles', { file: 'reference.psdt', output: 'extracted.icc' }, w)
  assert.equal(result.profile.id, 'display-p3')
  assert.deepEqual(readFileSync(target), Buffer.from(profileData))
  await assert.rejects(
    profileArgs(w, { op: 'colorProfile', action: 'assign', profileFile: '../reference.psd' }),
  )
})
