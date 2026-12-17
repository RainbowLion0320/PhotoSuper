import { readFileSync } from 'node:fs'
const read = (name) => new Uint8Array(readFileSync(new URL('../assets/' + name, import.meta.url)))
export const genericInk = read('color/generic-cmyk.bin')
export const wasm = read('color-engine.wasm')
export const profiles = [
  ['srgb', 'sRGB IEC61966-2.1 兼容', read('color/sRGB-v2-magic.icc')],
  ['display-p3', 'Display P3', read('color/DisplayP3-v4.icc')],
  ['adobe-rgb', 'Adobe RGB (1998) 兼容', read('color/AdobeCompat-v2.icc')],
  ['prophoto-rgb', 'ProPhoto RGB', read('color/ProPhoto-v4.icc')],
  ['rec2020', 'Rec. 2020', read('color/Rec2020-v4.icc')],
  ['rec709', 'Rec. 709', read('color/Rec709-v4.icc')],
  ['dci-p3', 'DCI-P3', read('color/DCI-P3-v4.icc')],
  ['linear-srgb', '线性 sRGB', read('color/scRGB-v2.icc')],
  ['wide-gamut', 'Wide Gamut RGB 兼容', read('color/WideGamutCompat-v2.icc')],
  ['sgray', 'sGray', read('color/sGrey-v4.icc')],
  ['cmyk-view', 'CGATS TR 001 预览', read('color/CGATS001Compat-v2-micro.icc')],
]
