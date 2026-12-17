import { readFileSync } from 'node:fs'
export const wasm = new Uint8Array(readFileSync(new URL('../assets/jpeg-engine.wasm', import.meta.url)))
