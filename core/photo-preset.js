import { check } from './surface.js'

// A swatch is a starting color. Density and preservation are independent
// controls, and only native color coordinates are written into phfl.
export const photoGroups = [
  ['冷暖', ['warm85', 'warmLBA', 'warm81', 'cool80', 'coolLBB', 'cool82']],
  ['色彩', ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'violet', 'magenta']],
  ['特效', ['sepia', 'deepRed', 'deepBlue', 'deepGreen', 'underwater']],
]
export const photoPresets = Object.freeze({
  warm85: ['加温滤镜 85', '#ec8a00'],
  warmLBA: ['加温滤镜 LBA', '#fa9600'],
  warm81: ['加温滤镜 81', '#ebb113'],
  cool80: ['冷却滤镜 80', '#006dff'],
  coolLBB: ['冷却滤镜 LBB', '#005dff'],
  cool82: ['冷却滤镜 82', '#00b5ff'],
  red: ['红色', '#ea1a1a'],
  orange: ['橙色', '#f58220'],
  yellow: ['黄色', '#f9e900'],
  green: ['绿色', '#23b14d'],
  cyan: ['青色', '#00c7d5'],
  blue: ['蓝色', '#155be8'],
  violet: ['紫色', '#8325c4'],
  magenta: ['洋红色', '#db0082'],
  sepia: ['棕褐色', '#ac7a33'],
  deepRed: ['深红色', '#b71617'],
  deepBlue: ['深蓝色', '#1b37a2'],
  deepGreen: ['深绿色', '#00836c'],
  underwater: ['水下', '#00c1ab'],
})
export function presetColor(id) {
  check(typeof id === 'string' && Object.hasOwn(photoPresets, id), '未知的照片滤镜预设')
  return photoPresets[id][1]
}
export function matchPhotoPreset(hex) {
  return Object.keys(photoPresets).find((id) => photoPresets[id][1] === hex.toLowerCase())
}
