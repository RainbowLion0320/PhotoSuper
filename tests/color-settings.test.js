import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync as read, writeFileSync as write, mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execute } from '../cli/engine.js'
import { Workspace } from '../cli/files.js'
import { profileArgs, proofOptions } from '../cli/profiles.js'
import { colorSettings, settingsProfile, maxSettingsSize } from '../core/color-settings.js'
import { profileOf, iccFile } from '../core/color-profile.js'
import { profileChoices, profileFromFile } from '../core/profile-reference.js'
import { settingsFixture } from './csf-fixture.js'
import { localCMYK } from './local-cmyk.js'
const rgb = profileOf('display-p3').bytes
const gray = profileOf('sgray').bytes
const sample = () => settingsFixture({ wRGB: rgb, wCMY: null, wGry: gray, wSpt: gray })
test('CSF reads the documented slots only and distinguishes process gray from spot', async () => {
  const b = sample()
  const x = colorSettings(Buffer.concat([Buffer.alloc(5), b]).subarray(5))
  assert.deepEqual(Object.keys(x), ['RGB', 'Grayscale', 'Spot'])
  assert.equal(x.RGB, profileOf('display-p3'))
  assert.equal(x.Spot, x.Grayscale)
  assert.throws(() => settingsProfile(x, 'CMYK'), /没有嵌入/)
  assert.throws(() => settingsProfile(x, 'toString'), /请指定/)
  const file = new File([b], 'source.CsF')
  assert.deepEqual(await profileChoices(file), x)
  assert.equal(await profileFromFile(file, 'RGB'), x.RGB)
  await assert.rejects(profileFromFile(file), /请指定/)
  await assert.rejects(profileChoices({ size: maxSettingsSize + 1, name: 'a.csf' }), /超过/)
  assert.deepEqual(Object.keys(colorSettings(settingsFixture({ note: rgb, wGry: gray }))), ['Grayscale'])
})
test('CSF rejects broken, mismatched, overlapping and ambiguous ICC records', () => {
  const wrong = (change, re) => {
    const b = sample()
    change(b)
    assert.throws(() => colorSettings(b), re)
  }
  const offset = sample().readUInt32BE(136)
  wrong((b) => b.writeUInt32BE(b.length - 1, 0), /文件头/)
  wrong((b) => b.write('acsp', 36), /文件头/)
  wrong((b) => b.writeUInt32BE(0xffffffff, 128), /越界/)
  wrong((b) => b.writeUInt32BE(b.length - 10, 136), /长度/)
  wrong((b) => b.write('wRGB', 144), /重复/)
  wrong((b) => b.writeUInt32BE(offset + 4, 148), /重叠/)
  wrong((b) => b.write('data', offset), /记录无效/)
  wrong((b) => b.writeUInt32BE(16, offset + 8), /大小/)
  wrong((b) => b.write('bad!', offset + 44), /文件头/)
  assert.throws(() => colorSettings(settingsFixture({ wCMY: rgb })), /不符/)
  assert.throws(() => colorSettings(settingsFixture({ wRGB: null })), /没有可用/)
})
test('CSF lists each slot, exports exactly one ICC and restricts model file access to the project', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'photosuper-csf-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = 'press.csf'
  write(join(root, file), sample())
  const ws = new Workspace(root)
  const call = async (args) => (await execute('profiles', args, ws)).result
  assert.deepEqual(
    (await call({ file })).spaces.map((x) => x.workingSpace),
    ['RGB', 'Grayscale', 'Spot'],
  )
  await assert.rejects(call({ file, output: 'copy.icc' }), /one CSF/)
  await assert.rejects(call({ file: '../press.csf' }))
  await assert.rejects(call({ profile: 'srgb', space: 'RGB' }), /requires a CSF/)
  const info = await call({ file, space: 'RGB', output: 'p3.icc' })
  assert.deepEqual(read(join(root, 'p3.icc')), Buffer.from(rgb))
  assert.equal(info.profile.id, 'display-p3')
  const mode = { op: 'convertMode', profileFile: file, mode: 'Grayscale' }
  assert.deepEqual((await profileArgs(ws, mode, 'RGB')).profileData, gray)
  const assign = { op: 'colorProfile', action: 'assign', profileFile: file }
  assert.deepEqual((await profileArgs(ws, assign, 'Indexed')).profileData, rgb)
  assert.deepEqual((await profileArgs(ws, assign, 'Duotone')).profileData, gray)
  await assert.rejects(
    profileArgs(ws, { ...assign, space: 'Spot', profileFile: 'p3.icc' }, 'Grayscale'),
    /requires a CSF/,
  )
  await assert.rejects(proofOptions(ws, { proof: file }), /没有嵌入/)
})
test(
  'CSF proof and untagged press rendering select CMYK, never the first RGB record',
  { skip: !existsSync(localCMYK) },
  async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'photosuper-csf-'))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const ws = new Workspace(root)
    const cmyk = iccFile(read(localCMYK)).bytes
    write(join(root, 'press.csf'), settingsFixture({ wRGB: rgb, wCMY: cmyk }))
    assert.deepEqual((await proofOptions(ws, { proof: 'press.csf' })).profile.bytes, cmyk)
    const work = await profileArgs(ws, { op: 'colorProfile', action: 'working', profileFile: 'press.csf' })
    assert.deepEqual(work.profileData, cmyk)
  },
)
