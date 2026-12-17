import { decodePng, encodePng } from './png-pixels.js'
import { imageProfile } from './color-export.js'
import { profileOf } from './color-profile.js'
import { straightData } from './precision.js'
import { pixelsToCanvas } from './field-pixels.js'

import { rememberRaster } from './raster-input.js'
export { rasterSettings as pngSettings, inheritRaster as inheritPng } from './raster-input.js'
export function pngCanvas(bytes) {
  const { width, height, data, depth, mode, resolution } = decodePng(bytes)
  const pixels = { width, height, data }
  const canvas = pixelsToCanvas(pixels)
  const info = { mode, depth }
  if (resolution) info.resolution = resolution
  try {
    const profile = imageProfile(bytes)
    if (profile?.mode === mode) info.profile = profile
    else if (profile && mode === 'Grayscale' && profile === profileOf('srgb')) info.profile = profileOf('sgray')
    else if (profile) info.warning = 'PNG 颜色配置与像素模式不一致，请核对颜色'
  } catch (error) {
    info.warning = '未能载入 PNG 颜色配置 · ' + error.message
  }
  return rememberRaster(canvas, info)
}
export function clipboardPng(canvas) {
  const pixels = straightData(canvas)
  if (!pixels || pixels.data instanceof Float32Array) return
  return new Blob([encodePng(pixels)], { type: 'image/png' })
}
