export { default as genericInk } from '../assets/color/generic-cmyk.bin'
export { default as wasm } from '../assets/color-engine.wasm'
import f0 from '../assets/color/sRGB-v2-magic.icc'
import f1 from '../assets/color/DisplayP3-v4.icc'
import f2 from '../assets/color/AdobeCompat-v2.icc'
import f3 from '../assets/color/ProPhoto-v4.icc'
import f4 from '../assets/color/Rec2020-v4.icc'
import f5 from '../assets/color/Rec709-v4.icc'
import f6 from '../assets/color/DCI-P3-v4.icc'
import f7 from '../assets/color/scRGB-v2.icc'
import f8 from '../assets/color/WideGamutCompat-v2.icc'
import f9 from '../assets/color/sGrey-v4.icc'
import f10 from '../assets/color/CGATS001Compat-v2-micro.icc'
export const profiles = [
  ['srgb', 'sRGB IEC61966-2.1 兼容', f0],
  ['display-p3', 'Display P3', f1],
  ['adobe-rgb', 'Adobe RGB (1998) 兼容', f2],
  ['prophoto-rgb', 'ProPhoto RGB', f3],
  ['rec2020', 'Rec. 2020', f4],
  ['rec709', 'Rec. 709', f5],
  ['dci-p3', 'DCI-P3', f6],
  ['linear-srgb', '线性 sRGB', f7],
  ['wide-gamut', 'Wide Gamut RGB 兼容', f8],
  ['sgray', 'sGray', f9],
  ['cmyk-view', 'CGATS TR 001 预览', f10],
]
