// Portable Windows distribution. Only the WebView2 SDK redistributables
// and our embedded editor are shipped. No local server or Node at runtime.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { createCanvas } from '@napi-rs/canvas'
import { zipSync } from 'fflate'

if (process.platform !== 'win32') throw Error('请在 Windows 上构建桌面版')
const load = (path) => readFile(path)
const version = JSON.parse(await readFile('package.json', 'utf8')).version
const build = 'build/dotnet'
const dest = 'build/PhotoSuper-Windows-x64'
await mkdir(dest, { recursive: true })

// Match mac/Icon.swift, including the gap between the two tiles.
function draw(n) {
  const canvas = createCanvas(n, n)
  const c = canvas.getContext('2d')
  c.scale(n / 1024, n / 1024)
  const paint = (from, to, x, y, dx, dy) => {
    const g = c.createLinearGradient(x, y, dx, dy)
    g.addColorStop(0, from)
    g.addColorStop(1, to)
    c.fillStyle = g
    c.fill()
  }
  c.beginPath()
  c.roundRect(50, 50, 924, 924, 208)
  paint('#313639', '#0d0f11', 340, 75, 635, 965)
  c.strokeStyle = '#ffffff29'
  c.lineWidth = 5
  c.stroke()
  for (const y of [606, 419]) {
    c.beginPath()
    c.moveTo(547, y - 158)
    c.lineTo(793, y - 28)
    c.bezierCurveTo(818, y - 15, 818, y + 15, 793, y + 28)
    c.lineTo(547, y + 158)
    c.bezierCurveTo(525, y + 170, 499, y + 170, 477, y + 158)
    c.lineTo(231, y + 28)
    c.bezierCurveTo(206, y + 15, 206, y - 15, 231, y - 28)
    c.lineTo(477, y - 158)
    c.bezierCurveTo(499, y - 170, 525, y - 170, 547, y - 158)
    c.closePath()
    c.lineWidth = 66
    c.strokeStyle = '#1b1f20'
    c.stroke()
    if (y > 500) paint('#36dda8', '#d0ff60', 256, 625, 768, 600)
    else paint('#41deb1', '#adffd6', 345, 560, 676, 310)
  }
  return canvas.toBuffer('image/png')
}
const sizes = [16, 24, 32, 48, 64, 128, 256]
const header = Buffer.alloc(6 + 16 * sizes.length)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
const png = sizes.map((n, i) => {
  const image = draw(n)
  const p = 6 + i * 16
  header[p] = header[p + 1] = n & 255
  header.writeUInt16LE(1, p + 4)
  header.writeUInt16LE(32, p + 6)
  header.writeUInt32LE(image.length, p + 8)
  header.writeUInt32LE(offset, p + 12)
  offset += image.length
  return image
})
await writeFile('build/PhotoSuper.ico', Buffer.concat([header, ...png]))
const task = spawnSync('dotnet', [
  'build', 'windows/PhotoSuper.csproj', '-c', 'Release', '--artifacts-path', build,
  '-p:RestoreLockedMode=true', '-p:Version=' + version, '--nologo',
], { stdio: 'inherit', windowsHide: true })
if (task.error) throw task.error
if (task.status !== 0) process.exit(task.status || 1)

const bin = join(build, 'bin/PhotoSuper/release')
const assets = JSON.parse(await readFile(join(build, 'obj/PhotoSuper/project.assets.json'), 'utf8'))
const sdk = Object.values(assets.libraries).find((a) => a.path.startsWith('microsoft.web.webview2/'))
const root = join(Object.keys(assets.packageFolders)[0], sdk.path)
const files = {}
for (const [name, src] of Object.entries({
  'PhotoSuper.exe': join(bin, 'PhotoSuper.exe'),
  'PhotoSuper.exe.config': join(bin, 'PhotoSuper.exe.config'),
  'Microsoft.Web.WebView2.Core.dll': join(bin, 'Microsoft.Web.WebView2.Core.dll'),
  'Microsoft.Web.WebView2.WinForms.dll': join(bin, 'Microsoft.Web.WebView2.WinForms.dll'),
  'WebView2Loader.dll': join(root, 'runtimes/win-x64/native/WebView2Loader.dll'),
  'WebView2-LICENSE.txt': join(root, 'LICENSE.txt'),
  'WebView2-NOTICE.txt': join(root, 'NOTICE.txt'),
  'LICENSE.txt': 'LICENSE',
  'THIRD_PARTY_NOTICES.txt': 'THIRD_PARTY_NOTICES.txt',
  'README.txt': 'windows/README.md',
})) {
  await copyFile(src, join(dest, name))
  files['PhotoSuper/' + name] = await load(join(dest, name))
}
const archive = zipSync(files, { level: 6 })
const name = 'PhotoSuper-Windows-x64.zip'
await writeFile('build/' + name, archive)
const hash = createHash('sha256').update(archive).digest('hex')
await writeFile('build/' + name + '.sha256', hash + '  ' + name + '\n')
console.log(dest + '/PhotoSuper.exe\n' + name, archive.length, 'bytes · SHA-256', hash)
