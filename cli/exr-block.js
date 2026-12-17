import { readFileSync } from 'node:fs'
export const loadBlock = () => readFileSync(new URL('../assets/exr-block.wasm', import.meta.url))
