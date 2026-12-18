// Compile a test-only subclass against the real unpacked application.
// All inputs, saves and browser data are confined to the new test directory.
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'

export function packageTrial(prefix, test, zip = readFileSync('build/PhotoSuper-Windows-x64.zip')) {
  mkdirSync('output', { recursive:true })
  const cwd = mkdtempSync(resolve('output/' + prefix + '-'))
  const at = name => join(cwd,name)
  for (const [path,bytes] of Object.entries(unzipSync(zip))) {
    assert.match(path,/^PhotoSuper\/[\w.-]+\.(exe|config|dll|txt)$/)
    writeFileSync(at(path.split('/')[1]),bytes)
  }
  copyFileSync(at('PhotoSuper.exe.config'),at('PhotoSuper.Smoke.exe.config'))
  const compile = spawnSync(join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),[
    '/nologo','/platform:x64','/target:exe','/out:PhotoSuper.Smoke.exe','/codepage:65001',
    '/reference:PhotoSuper.exe,System.Drawing.dll,System.Web.Extensions.dll,System.Windows.Forms.dll,Microsoft.Web.WebView2.Core.dll,Microsoft.Web.WebView2.WinForms.dll',
    resolve('windows/tests/IsolatedEditor.cs'),resolve('windows/tests/'+test+'.cs')
  ],{ cwd, windowsHide:true, stdio:'inherit' })
  if (compile.error) throw compile.error
  assert.equal(compile.status,0)
  return {cwd,at}
}
