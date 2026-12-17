// Render the very same WPF window as the installer with a simulated engine.
// No product detection, registry changes or package operations are started.
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'
import { buildSetup } from '../setup/build.js'

const target = resolve('output/setup-preview/current')
const view = await buildSetup({ work: resolve('output/setup-preview/assembly'), preview: true })
const check = spawnSync(view, [target], { windowsHide: true, timeout: 30000 })
if (check.error) throw check.error
if (check.status !== 0) throw Error(await readFile(target + '/failure.txt', 'utf8').catch(() => 'Preview failed'))
console.log('Setup UI checks passed. Screens in', target)
