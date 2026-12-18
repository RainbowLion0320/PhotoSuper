import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createOfflineDetector } from '../core/offline-selection.js'
import { objectDetector } from '../core/photocraft.js'
import { fileURLToPath } from 'node:url'
const executable = fileURLToPath(new URL('../build/photosuper-vision', import.meta.url))
export const vision =
  process.platform === 'darwin' && existsSync(executable)
    ? (request) => {
        const result = spawnSync(executable, [], {
          input: JSON.stringify(request),
          encoding: 'utf8',
          timeout: 30000,
          maxBuffer: 24 * 1024 * 1024,
        })
        if (result.status !== 0)
          throw Error(
            result.error?.message || result.stderr.trim().split('\n').at(-1) || 'Vision unavailable',
          )
        return JSON.parse(result.stdout)
      }
    : undefined

let detector, craft
export const segmentation = {
  vision,
  offline(request) {
    if (['photocraft', 'erase'].includes(request.kind)) {
      craft ??= objectDetector(readFileSync(new URL('../assets/photocraft.wasm', import.meta.url)))
      return craft(request)
    }
    detector ??= createOfflineDetector(
      readFileSync(new URL('../assets/selection-kernels.wasm', import.meta.url)),
      (key) => readFileSync(new URL('../assets/' + key + '-model.bin', import.meta.url)),
    )
    return detector(request)
  },
}
