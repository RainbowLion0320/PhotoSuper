// Public EXE with a purpose-built WPF bootstrapper. Burn caches and services
// a per-user MSI containing the exact portable files under a single ARP entry.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { unzipSync } from 'fflate'

const name = 'PhotoSuper-Windows-x64'
const portable = resolve('build', name)
const license = await readFile('windows/setup/NOTICE.txt', 'utf8')
export const version = JSON.parse(await readFile('package.json', 'utf8')).version

function dotnet(...args) {
  const task = spawnSync('dotnet', [
    'build', ...args, '--nologo', '-c', 'Release', '-p:RestoreLockedMode=true',
  ], { stdio: 'inherit', windowsHide: true })
  if (task.error) throw task.error
  if (task.status !== 0) throw Error('构建失败 ' + args[0])
}

async function checksum(file) {
  const bytes = await readFile(file)
  const hash = createHash('sha256').update(bytes).digest('hex')
  const base = file.split(/[\\/]/).at(-1)
  await writeFile(file + '.sha256', hash + '  ' + base + '\n')
  console.log(base, bytes.length, 'bytes · SHA-256', hash)
}

export async function buildSetup({
  root = 'PhotoSuper', work = resolve('build/installer'), product = version,
  packageSource, bundleSource, target = resolve('build'), msiOnly = false,
  harness = false, preview = false, payload = portable,
} = {}) {
  if (process.platform !== 'win32') throw Error('请在 Windows 上构建安装包')
  if (!/^PhotoSuper(-Test-[a-f0-9]{12})?$/.test(root)) throw Error('Invalid product identity')
  if (root === 'PhotoSuper' && (harness || packageSource || bundleSource || product !== version || payload !== portable))
    throw Error('Test builds require a separate identity')
  if (root !== 'PhotoSuper' && (!packageSource || !bundleSource || !target.startsWith(resolve('output') + '\\')))
    throw Error('Missing isolated test sources')
  await mkdir(work, { recursive: true })
  await mkdir(target, { recursive: true })
  await copyFile('build/PhotoSuper.ico', join(work, 'PhotoSuper.ico'))
  const zip = unzipSync(await readFile(payload + '.zip'))
  let size = 0
  for (const [path, data] of Object.entries(zip)) {
    if (!/^PhotoSuper\/[\w.-]+$/.test(path)) throw Error('Unexpected portable path')
    const file = await readFile(join(payload, path.split('/')[1]))
    if (!file.equals(data)) throw Error('Portable and installer payloads differ for ' + path)
    size += file.length
  }
  if (Object.keys(zip).length !== 10) throw Error('Unexpected portable manifest')
  const cs = join(work, 'Identity.cs')
  await writeFile(cs, [
    'namespace PhotoSuper.Setup {',
    '    internal static class Identity {',
    '        internal const string Root = ' + JSON.stringify(root) + ';',
    '        internal const long Bytes = ' + size + 'L;',
    '        internal const string Notice = ' + JSON.stringify(license) + ';',
    '    }',
    '}', '',
  ].join('\n'))
  const common = ['-p:ProductVersion=' + product, '-p:Payload=' + payload, '-p:PackageAssets=' + work]
  const directories = (folder) => [
    '-p:BaseIntermediateOutputPath=' + folder + '/obj/', '-p:OutputPath=' + folder + '/bin/',
  ]
  const msi = join(work, 'bin', name + '.msi')
  if (!preview) {
    dotnet(
      'windows/setup/PhotoSuper.wixproj', ...common, ...directories(work),
      ...(packageSource ? ['-p:PackageSource=' + packageSource] : []),
    )
    await checksum(msi)
    if (msiOnly) return msi
  }
  const platform = join(work, 'dotnet')
  dotnet(
    'windows/setup/Bootstrap/PhotoSuper.Setup.csproj', '--artifacts-path', platform,
    '-p:SetupIdentity=' + cs, '-p:Version=' + product,
    ...(preview ? ['-p:SetupPreview=true'] : []), ...(harness ? ['-p:SetupIntegration=true'] : []),
  )
  const bootstrap = join(platform, 'bin/PhotoSuper.Setup/release_win-x64')
  const view = join(bootstrap, 'PhotoSuper.Setup.exe')
  if (preview) return view
  const exe = await readFile(view)
  if (exe.includes(Buffer.from(process.cwd())) || exe.includes(Buffer.from(process.cwd(), 'utf16le')))
    throw Error('Local path found in installer')
  const bundle = join(work, 'bundle')
  dotnet(
    'windows/setup/Bundle/PhotoSuper.Bundle.wixproj', ...common, ...directories(bundle),
    '-p:Bootstrap=' + bootstrap, '-p:Msi=' + msi,
    ...(bundleSource ? ['-p:BundleSource=' + bundleSource] : []),
  )
  const output = join(target, name + '.exe')
  await copyFile(join(bundle, 'bin', name + '.exe'), output)
  if ((await stat(output)).size < (await stat(msi)).size) throw Error('Missing compressed installer payload')
  await checksum(output)
  return output
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await buildSetup()
