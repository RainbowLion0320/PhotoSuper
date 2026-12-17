import { spawnSync } from 'node:child_process'
import { generateKeyPairSync, createHash, sign } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { zipSync, unzipSync } from 'fflate'
import assert from 'node:assert/strict'

// Neither the project signing key nor the actual Windows profile is involved.
const base = mkdtempSync(resolve('output/portable-'))
const test = join(base, '移动 工作目录')
mkdirSync(test)
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 })
writeFileSync(join(base, 'key.json'), JSON.stringify(publicKey.export({ format: 'jwk' })))
const files = ['windows/tests/PortableCycle.cs', 'windows/updates/DesktopUpdates.cs',
  'windows/updates/ReleaseFeed.cs', 'windows/updates/UpdateStage.cs']
const xml = path => resolve(path).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
const project = join(base, 'PhotoSuper.csproj')
writeFileSync(project, `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>net48</TargetFramework><LangVersion>latest</LangVersion>
    <PlatformTarget>x64</PlatformTarget><Product>PhotoSuper</Product>
    <OutputType>Exe</OutputType><EnableDefaultItems>false</EnableDefaultItems>
  </PropertyGroup>
  <ItemGroup>
    ${files.map(path => '<Compile Include="' + xml(path) + '"/>').join('\n    ')}
    <Reference Include="System.Web.Extensions"/><Reference Include="System.Windows.Forms"/>
    <Reference Include="System.Security"/><Reference Include="System.IO.Compression"/>
    <EmbeddedResource Include="key.json" LogicalName="update-key.json"/>
  </ItemGroup>
</Project>`)
const run = (cmd, args) => {
  const result = spawnSync(cmd, args, { cwd: base, windowsHide: true, stdio: 'inherit', timeout: 60000 })
  if (result.error) throw result.error
  assert.equal(result.status, 0)
}
const build = version => {
  const out = join(base, version)
  run('dotnet', ['build', project, '-p:Version=' + version, '--artifacts-path', out, '-c', 'Release', '--nologo'])
  return readFileSync(join(out, 'bin/PhotoSuper/release/PhotoSuper.exe'))
}
const old = build('0.1.9'), next = build('0.1.10')
const fixture = unzipSync(readFileSync('build/PhotoSuper-Windows-x64.zip'))
for (const path of Object.keys(fixture)) {
  assert.match(path, /^PhotoSuper\/[\w.-]+$/)
  writeFileSync(join(test, basename(path)), path.endsWith('.exe') ? old : fixture[path])
}
fixture['PhotoSuper/PhotoSuper.exe'] = next
fixture['PhotoSuper/README.txt'] = Buffer.from('updated')
const archive = zipSync(fixture)
const artifact = { size: archive.length, sha256: createHash('sha256').update(archive).digest('hex') }
const payload = Buffer.from(JSON.stringify({
  schema: 1, product: 'PhotoSuper', version: '0.1.10', notes: ['隔离测试'], zip: artifact, exe: artifact, html: artifact,
}))
writeFileSync(join(test, 'fixture.zip'), archive)
writeFileSync(join(test, 'fixture.json'), JSON.stringify({
  payload: payload.toString('base64'), signature: sign('sha256', payload, privateKey).toString('base64'),
}))
writeFileSync(join(test, '保留.psd'), 'my document')
run(join(test, 'PhotoSuper.exe'), ['start'])
const marker = join(test, 'restarted.txt')
for (let i = 0; i < 120 && !existsSync(marker); ++i) await delay(125)
assert.equal(readFileSync(marker, 'utf8'), '0.1.10')
for (const [name, bytes] of Object.entries(fixture))
  assert(readFileSync(join(test, basename(name))).equals(bytes), name)
assert.equal(readFileSync(join(test, '保留.psd'), 'utf8'), 'my document')
console.log('PASS portable 0.1.9 → 0.1.10, process handoff, automatic restart, all 10 files and retained PSD')
