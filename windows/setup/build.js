// Build a per-user MSI around exactly the same files as the portable app.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createCanvas, loadImage } from '@napi-rs/canvas'

if (process.platform !== 'win32') throw Error('请在 Windows 上构建安装包')
const name = 'PhotoSuper-Windows-x64'
const work = resolve('build/installer')
const payload = resolve('build', name)
const version = JSON.parse(await readFile('package.json', 'utf8')).version
await mkdir(work, { recursive: true })
await copyFile('build/PhotoSuper.ico', join(work, 'PhotoSuper.ico'))
const ico = await readFile('build/PhotoSuper.ico')
const entry = 6 + 16 * (ico.readUInt16LE(4) - 1)
const mark = await loadImage(ico.subarray(ico.readUInt32LE(entry + 12)))

// Portable 24-bit DIBs for the two fixed-size Windows Installer surfaces.
function banner(side) {
  const width = 493,
    height = side ? 312 : 58
  const canvas = createCanvas(width, height),
    c = canvas.getContext('2d')
  c.fillStyle = '#ffffff'
  c.fillRect(0, 0, width, height)
  if (side) {
    const g = c.createLinearGradient(0, 0, 165, height)
    g.addColorStop(0, '#18262e')
    g.addColorStop(1, '#0a1118')
    c.fillStyle = g
    c.fillRect(0, 0, 164, height)
    for (let y = 220; y <= 430; y += 13) {
      c.beginPath()
      c.moveTo(-30, y)
      c.lineTo(64, y - 50)
      c.lineTo(164, y + 4)
      c.strokeStyle = '#65d6cc51'
      c.stroke()
    }
    c.drawImage(mark, 40, 78, 84, 84)
  } else c.drawImage(mark, 436, 4, 50, 50)
  const data = c.getImageData(0, 0, width, height).data
  const stride = (width * 3 + 3) & ~3
  const buf = Buffer.alloc(54 + stride * height)
  buf.write('BM')
  for (const [pos, num] of [
    [2, buf.length],
    [10, 54],
    [14, 40],
    [18, width],
    [22, height],
    [34, stride * height],
  ])
    buf.writeUInt32LE(num, pos)
  buf.writeUInt16LE(1, 26)
  buf.writeUInt16LE(24, 28)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dst = 54 + (height - y - 1) * stride + x * 3,
        src = (y * width + x) * 4
      for (let k = 0; k < 3; k++) buf[dst + k] = data[src + 2 - k]
    }
  return buf
}

const license = (await readFile('LICENSE', 'utf8'))
  .trim()
  .replace(/\r/g, '')
  .replace(/([{}\\])/g, '\\$1')
  .replace(/\n\n/g, '\\par\\par ')
  .replace(/\n/g, ' ')
await Promise.all([
  writeFile(
    join(work, 'License.rtf'),
    '{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Segoe UI;}}\\f0\\fs18 ' + license + '}',
  ),
  writeFile(join(work, 'Banner.bmp'), banner(false)),
  writeFile(join(work, 'Dialog.bmp'), banner(true)),
])
const build = spawnSync(
  'dotnet',
  [
    'build',
    'windows/setup/PhotoSuper.wixproj',
    '-c',
    'Release',
    '--nologo',
    '-p:RestoreLockedMode=true',
    '-p:BaseIntermediateOutputPath=' + work + '/obj/',
    '-p:OutputPath=' + work + '/bin/',
    '-p:ProductVersion=' + version,
    '-p:Payload=' + payload,
    '-p:PackageAssets=' + work,
  ],
  { stdio: 'inherit', windowsHide: true },
)
if (build.error) throw build.error
if (build.status !== 0) process.exit(build.status || 1)
const output = name + '.msi'
const file = await readFile(join(work, 'bin', output))
await writeFile(join('build', output), file)
const hash = createHash('sha256').update(file).digest('hex')
await writeFile(join('build', output + '.sha256'), hash + '  ' + output + '\n')
console.log(output, file.length, 'bytes · SHA-256', hash)
