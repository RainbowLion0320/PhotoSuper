// Identical decoding in a browser worker and Node. No URLs, implicit
// sidecars, maker-note paths or embedded JPEG fallback are consulted.
import { cameraTemperature, customWhite } from './raw-white.js'
import { init, FlashRaw } from 'flashraw'
import { check } from './surface.js'
import { rawSettings, cameraParams } from './raw-options.js'
let ready
const mb = 1024 * 1024
const limits = {
  maxSamples: 330_000_000,
  maxDimension: 32768,
  maxMemory: 1650 * mb,
  maxOutputPixels: 110_000_000,
}
const clean = (s) => (typeof s === 'string' ? s.replace(/[\x00-\x1f]/g, ' ').slice(0, 256) : undefined)
const finite = (n) => (Number.isFinite(n) ? n : undefined)
export function cameraInfo(m) {
  const lens = m.lens,
    e = m.exposure || {},
    camera = m.camera
  return {
    format: clean(m.format),
    make: clean(camera?.canonicalMake || camera?.make),
    model: clean(camera?.canonicalModel || camera?.model),
    camera: clean(camera?.name || camera?.uniqueModel || camera?.model),
    lens: clean(lens?.model),
    captureTime: clean(m.captureTime),
    width: m.width,
    height: m.height,
    sensorWidth: m.rawWidth,
    sensorHeight: m.rawHeight,
    orientation: m.orientation || 1,
    iso: finite(e.iso),
    shutter: finite(e.exposureTime),
    aperture: finite(e.fNumber),
    focalLength: finite(e.focalLength),
    focalLength35mm: finite(e.focalLength35mm),
    exposureBias: finite(e.exposureBias),
    bits: finite(m.bitsPerSample),
    black: finite(m.blackLevel?.mean),
    white: finite(m.whiteLevel?.[0]),
    balance: m.whiteBalance?.slice(0, 4),
    kelvin: cameraTemperature(m),
    balanceApplied: !!m.whiteBalanceApplied,
    baselineExposure: finite(m.dng?.baselineExposure),
    cfa: m.cfa ? { width: m.cfa.width, height: m.cfa.height, pattern: m.cfa.pattern?.slice(0, 256) } : null,
    compression: clean(m.compression),
    dngVersion: clean(m.dngVersion),
    hasLocation: !!(m.gps?.latitude != null || m.gps?.longitude != null),
    gainMaps: !!m.dng?.gainTableMap,
    embeddedProfile: clean(m.dng?.profile?.name),
  }
}
export function startCamera(wasm) {
  ready ??= init({ threads: false, jpegxl: 'always', wasm }).catch((e) => {
    ready = null
    throw e
  })
  return ready
}
export async function rawSession(data, wasm) {
  check(
    data instanceof Uint8Array && data.length >= 32 && data.length <= 512 * mb,
    'RAW 文件为空、被截断或超过 512 MiB',
  )
  await startCamera(wasm)
  let file
  try {
    file = await FlashRaw.open(data, { limits })
  } catch (e) {
    throw Error('相机原稿无法解析 · ' + e.message)
  }
  let info
  try {
    info = cameraInfo(file.metadata)
    check(
      info.sensorWidth > 0 && info.sensorHeight > 0 && info.width > 0 && info.height > 0,
      '无法确定 RAW 画幅',
    )
  } catch (e) {
    file.close()
    throw e
  }
  let active = true
  return {
    info,
    close() {
      if (active) {
        active = false
        file.close()
      }
    },
    async xmp() {
      check(active, '显影会话已关闭')
      const packet = await file.xmpBytes()
      return packet && packet.length <= 4 * mb ? packet : null
    },
    async decode(input = {}, preview = false, profile) {
      check(active, '显影会话已关闭')
      const settings = rawSettings(input)
      const options = cameraParams(settings)
      const gains = customWhite(file.metadata, settings.kelvin)
      if (gains) options.whiteBalanceMultipliers = gains
      const scaled =
        preview &&
        settings.demosaic === 'auto' &&
        info.width * info.height > 3_000_000 &&
        info.cfa?.width === 2
      if (scaled) options.demosaic = 'half-size'
      if (profile != null)
        check(
          profile instanceof Uint8Array && profile.length > 8 && profile.length <= 32 * mb,
          'DCP 配置无效或超过 32 MiB',
        )
      let frame
      try {
        frame = await file.decode({
          ...options,
          output: 'linear-rgb',
          backend: 'auto',
          limits,
          previewFallback: false,
          corruptionPolicy: 'strict',
          cameraProfile: profile,
        })
      } catch (e) {
        throw Error('相机原始数据显影失败 · ' + e.message)
      }
      const { width, height, orientation, data, channels, source, incomplete } = frame
      check(source === 'sensor' && !incomplete, '未能完整解码传感器数据，已停止打开')
      check(
        data instanceof Float32Array && channels === 3 && data.length === width * height * 3,
        'RAW 解码输出大小或通道数有误',
      )
      return {
        width,
        height,
        orientation: orientation || 1,
        data,
        info,
        source,
        balancedKelvin: gains ? settings.kelvin : undefined,
        profile: settings.profile,
        scaled: !!scaled,
        decoder: frame.backend?.decode,
        cautions: (frame.warnings ?? [])
          .slice(0, 32)
          .map((p) => clean(p.message))
          .filter(Boolean),
      }
    },
  }
}
export async function decodeCamera(data, settings = {}, profile) {
  const session = await rawSession(data)
  try {
    return await session.decode(settings, false, profile)
  } finally {
    session.close()
  }
}
