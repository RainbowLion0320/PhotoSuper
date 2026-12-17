import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'

const dir = mkdtempSync(resolve('output/updates-'))
const archive = unzipSync(readFileSync('build/PhotoSuper-Windows-x64.zip'))
for (const [name, data] of Object.entries(archive)) {
  assert.match(name, /^PhotoSuper\/[\w.-]+\.(exe|config|dll|txt)$/)
  writeFileSync(join(dir, name.split('/')[1]), data)
}
const run = (cmd, args) => {
  const result = spawnSync(cmd, args, { windowsHide: true, stdio: 'inherit', cwd: dir, timeout: 440000 })
  if (result.error) throw result.error
  if (result.status !== 0) throw Error('Update verification failed in ' + dir)
}
run(join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), [
  '/nologo', '/platform:x64', '/target:exe', '/out:PhotoSuper.Smoke.exe', '/codepage:65001',
  '/reference:PhotoSuper.exe,System.Web.Extensions.dll,System.Windows.Forms.dll,Microsoft.Web.WebView2.Core.dll,Microsoft.Web.WebView2.WinForms.dll',
  resolve('windows/tests/VerifyUpdates.cs'),
])
// Match the real desktop host, including its system TLS defaults.
writeFileSync(join(dir, 'PhotoSuper.Smoke.exe.config'), readFileSync(join(dir, 'PhotoSuper.exe.config')))
run(join(dir, 'PhotoSuper.Smoke.exe'), [resolve('build'), ...process.argv.slice(2)])
