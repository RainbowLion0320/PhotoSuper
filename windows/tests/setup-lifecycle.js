// Materialize an isolated copy of the installer graph. None of the Editor
// MSI identities, shell registrations or user directories are shared with
// the installed app. A previously published ZIP can supply the old editor.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
import { buildSetup, version } from '../setup/build.js'
import '../../cli/engine.js'
import { createDocument, saveDocument } from '../../core/document.js'

const args = process.argv.slice(2)
const run = args[0] === '--run'
if (run) args.shift()
assert(args.length <= 1, 'Usage: npm run win:setup-test -- [published-0.1.0-or-0.1.1.zip]')

const name = 'PhotoSuper-Windows-x64'
const id = randomBytes(6).toString('hex')
const root = 'PhotoSuper-Test-' + id
const target = resolve('output', root)
const dir = join(target, 'inputs')
await mkdir(dir, { recursive: true })
const guid = () => randomUUID().toUpperCase()
const legacyCode = guid(), currentCode = guid(), nextCode = guid()
const next = version.replace(/\d+$/, (patch) => String(Number(patch) + 1))
const packageSource = join(dir, 'Product.wxs')
const bundleSource = join(dir, 'Bundle.wxs')
const legacySource = join(dir, 'Prior.wxs')
let msi = (await readFile('windows/setup/PhotoSuper.wxs', 'utf8'))
  .replace(/(Guid|UpgradeCode)="[0-9A-F-]{36}"/g, (_, key) => key + '="' + guid() + '"')
  .replaceAll('Name="PhotoSuper"', 'Name="' + root + '"')
  .replaceAll('Software\\PhotoSuper\\Install', 'Software\\' + root + '\\Install')
  .replaceAll('Software\\Classes\\', 'Software\\' + root + '\\Classes\\')
  .replace('<Directory Id="INSTALLFOLDER"', [
    '<Directory Id="TestDesktop" Name="TestDesktop" />',
    '<Directory Id="TestPrograms" Name="TestPrograms" />',
    '<Directory Id="INSTALLFOLDER"',
  ].join('\n'))
  .replace('<RemoveFolder Id="RemoveEditor"', [
    '<RemoveFolder Id="DropTestPrograms" Directory="TestPrograms" On="uninstall" />',
    '<RemoveFolder Id="DropTestDesktop" Directory="TestDesktop" On="uninstall" />',
    '<RemoveFolder Id="RemoveEditor"',
  ].join('\n'))
  .replace('Directory="DesktopFolder"', 'Directory="TestDesktop"')
  .replace('Directory="ProgramMenuFolder"', 'Directory="TestPrograms"')
assert(!msi.includes('Software\\Classes\\') && !msi.includes('Name="PhotoSuper"'))
assert(!msi.includes('3F712D5E-7222-49CC-95DE-6077C4AC45DF'))
assert.equal([...msi.matchAll(/<Shortcut /g)].length, 2)
assert(!msi.match(/Directory="(DesktopFolder|ProgramMenuFolder)"/))
for (const [, key] of msi.matchAll(/ Key="(Software\\[^"]+)"/g))
  assert(key.startsWith('Software\\' + root + '\\'))
const bundle = (await readFile('windows/setup/Bundle/Bundle.wxs', 'utf8'))
  .replace('Name="PhotoSuper"', 'Name="' + root + '"')
  .replace('B2EAA86D-7FCA-40DF-9C72-B87EC5F4B840', guid())
assert(!bundle.includes('B2EAA86D-7FCA-40DF-9C72-B87EC5F4B840') && bundle.includes('Name="' + root + '"'))
await writeFile(packageSource, msi.replace('<Package ', '<Package ProductCode="' + currentCode + '" '))
await writeFile(legacySource, msi
  .replace('<Package ', '<Package ProductCode="' + legacyCode + '" ')
  .replace(/<Property Id="ARPSYSTEMCOMPONENT"[^>]*\/>/, '')
  .replace(/<Component Directory="INSTALLFOLDER" Id="DesktopLink"[\s\S]+?<\/Component>/, '')
  .replace(/<RegistryValue Root="HKCU" [^>]+Name="Version"[^>]+\/>/, ''))
await writeFile(bundleSource, bundle)
let payload, priorVersion = '0.1.0'
if (args.length) {
  const input = resolve(args[0])
  const bytes = await readFile(input)
  const digest = createHash('sha256').update(bytes).digest('hex')
  priorVersion = {
    e0c2760d3ebfcc25a1851504bebe3192c13d20f97f6c6aab4333d22ca61af860: '0.1.0',
    a1173343ad9f2efb96bf20816c18ea8ae2e695a7eb29e3fcb16e6c34840e67c2: '0.1.1',
  }[digest]
  assert(priorVersion, 'The previous ZIP must match the published file')
  if (priorVersion === '0.1.1')
    await writeFile(legacySource, msi.replace('<Package ', '<Package ProductCode="' + legacyCode + '" '))
  payload = join(dir, 'prior')
  await mkdir(payload)
  await copyFile(input, payload + '.zip')
  for (const [path, data] of Object.entries(unzipSync(bytes))) {
    assert(/^PhotoSuper\/[\w.-]+$/.test(path))
    await writeFile(join(payload, path.split('/')[1]), data, { flag: 'wx' })
  }
}

const config = { root, target, bundleSource, packageSource }
await writeFile(join(target, 'identity.json'), JSON.stringify({
  root, currentCode, legacyCode, version, priorVersion, next, nextCode, custom: '创作 工具',
}))
await writeFile(join(target, 'sample.psd'), saveDocument(createDocument(91, 83, '#468970')))
console.log('Testing upgrade from ' + priorVersion + ' to ' + version + ' and then ' + next)
await buildSetup({ ...config, product: priorVersion, packageSource: legacySource,
  target: join(target, 'prior-release'), work: join(target, 'prior'),
  msiOnly: priorVersion === '0.1.0', harness: true, payload })
await buildSetup({ ...config, work: join(target, 'current'), harness: true })
const nextSource = join(dir, 'Next.wxs')
await writeFile(nextSource, msi.replace('<Package ', '<Package ProductCode="' + nextCode + '" '))
await buildSetup({ ...config, target: join(target, 'later'), work: join(target, 'later/current'),
  product: next, packageSource: nextSource, harness: true })
console.log('Isolated setup ' + name + '.exe in ' + root)
if (run) {
  const check = spawnSync('powershell.exe', [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-File', 'windows/tests/SetupCycle.ps1', '-Identity', root,
  ], { windowsHide: true, stdio: 'inherit' })
  if (check.error) throw check.error
  if (check.status !== 0) throw Error('Check installer logs under ' + target)
}
