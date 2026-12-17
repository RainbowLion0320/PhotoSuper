import { readFileSync } from 'node:fs'
export const loadOrder = () => readFileSync(new URL('../assets/tiff-order.wasm', import.meta.url))
