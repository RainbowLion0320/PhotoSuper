import { imageProfile } from './color-export.js'
import { inkCodec } from './color-record.js'
import { decodeJpeg } from './jpeg-codec.js'
import { jpegPaths } from './jpeg-art.js'
import { readRasterInfo } from './info-raster.js'
import { parseExif } from './info-exif.js'
import { processImage } from './component-edit.js'
import { rememberRaster } from './raster-input.js'
import { pixelsToCanvas } from './field-pixels.js'

export { isJpeg } from './jpeg-codec.js'

function settings(bytes, mode, w, h) {
  const info = { mode, depth: 8 },
    art = {},
    warnings = []
  let orientation = 1,
    exifResolution
  try {
    const records = readRasterInfo(bytes, art)
    art.exif ??= records.get(1058) || records.get(1059)
  } catch (error) {
    warnings.push('JPEG 文件简介异常 · ' + error.message)
  }
  if (art.exif)
    try {
      const { root } = parseExif(art.exif)
      const n = root.num(274)
      if (Number.isInteger(n) && n >= 1 && n <= 8) orientation = n
      if ([2, 3].includes(root.num(296, 2))) exifResolution = root.num(282) * (root.num(296) === 3 ? 2.54 : 1)
    } catch (error) {
      warnings.push('JPEG 方向与分辨率异常 · ' + error.message)
    }
  info.resolution = [art.resolution, exifResolution, art.dpi, 72].find((v) => v >= 1 && v <= 32000)
  const swap = orientation >= 5
  const width = swap ? h : w,
    height = swap ? w : h
  const sx = [2, 3, 6, 7].includes(orientation) ? -1 : 1
  const sy = [3, 4, 7, 8].includes(orientation) ? -1 : 1
  if (art.paths)
    try {
      const matrix = [
        swap ? 0 : sx,
        swap ? sy : 0,
        swap ? sx : 0,
        swap ? 0 : sy,
        sx < 0 ? width : 0,
        sy < 0 ? height : 0,
      ]
      Object.assign(info, jpegPaths(art.paths, w, h, matrix))
    } catch (error) {
      warnings.push('JPEG 路径未能转入，请保留原稿 · ' + error.message)
    }
  try {
    const profile = imageProfile(bytes)
    if (profile?.mode === mode) {
      info.profile = profile
      if (mode === 'CMYK' && !inkCodec(info)?.encode)
        warnings.push('嵌入的 CMYK 配置仅用于预览。新像素将按通用分色模型写入。')
    } else if (profile) warnings.push('JPEG 颜色配置与像素模式不一致，请核对颜色')
  } catch (error) {
    delete info.profile
    warnings.push('未能载入 JPEG 颜色配置 · ' + error.message)
  }
  if (warnings.length) info.warning = warnings.join(' · ')
  const first = (sx < 0 ? width - 1 : 0) + (sy < 0 ? (height - 1) * width : 0)
  return { info, width, height, first, dx: swap ? sy * width : sx, dy: swap ? sx : sy * width }
}

export function jpegCanvas(bytes) {
  const { data, channels, width: w, height: h, adobe } = decodeJpeg(bytes)
  const mode = channels === 4 ? 'CMYK' : channels === 1 ? 'Grayscale' : 'RGB'
  const { info, width, height, first, dx, dy } = settings(bytes, mode, w, h)
  const pixels = { width, height, data: new Uint8ClampedArray(width * height * 4) }
  const rgba = pixels.data
  if (channels === 4) {
    const planes = Array.from({ length: 4 }, () => new Uint8Array(width * height))
    // PSD stores paper as 255. Adobe JPEGs (including transformed YCCK)
    // share this convention. Unmarked CMYK stores ink, paper is zero.
    const xor = adobe === -1 ? 255 : 0
    for (let y = 0, k = 0; y < h; y++)
      for (let x = 0, i = first + y * dy; x < w; x++, i += dx) {
        for (let c = 0; c < 4; c++) planes[c][i] = data[k++] ^ xor
        rgba[4 * i + 3] = 255
      }
    return rememberRaster(processImage(info, pixels, planes), info)
  }
  for (let y = 0, k = 0; y < h; y++)
    for (let x = 0, i = 4 * (first + y * dy); x < w; x++, i += 4 * dx) {
      if (channels === 1) rgba[i] = rgba[i + 1] = rgba[i + 2] = data[k++]
      else {
        rgba[i] = data[k++]
        rgba[i + 1] = data[k++]
        rgba[i + 2] = data[k++]
      }
      rgba[i + 3] = 255
    }
  return rememberRaster(pixelsToCanvas(pixels), info)
}
