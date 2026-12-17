import { check } from './surface.js'
import { maskCache, refreshMaskedFill } from './shape-paint.js'

// Channel -2 may be Photoshop's compatibility raster of an existing vector
// mask. Its pixel mask, if present, is stored in channel -3. The densities
// and feather radii of both are kept on the main record.
export function userMask(l) {
  const m = l.mask
  if (m?.fromVectorData)
    return (
      l.realMask && { ...l.realMask, userMaskDensity: m.userMaskDensity, userMaskFeather: m.userMaskFeather }
    )
  return m?.canvas || m?.channelPresent || m?.defaultColor === 0 ? m : undefined
}
export function vectorSettings(m) {
  if (m?.vectorMaskDensity == null && m?.vectorMaskFeather == null) return
  return { defaultColor: 255, vectorMaskDensity: m.vectorMaskDensity, vectorMaskFeather: m.vectorMaskFeather }
}
export function dropVectorMask(l) {
  const old = l.mask
  if (!old) return false
  if (old.fromVectorData) {
    l.mask = userMask(l)
    delete l.realMask
    return true
  }
  if (!vectorSettings(old)) return false
  l.mask = userMask(l) ? { ...old } : undefined
  if (l.mask) {
    delete l.mask.vectorMaskDensity
    delete l.mask.vectorMaskFeather
  }
  return true
}
export function setUserMask(d, l, m, mark) {
  const old = l.mask
  check(
    !(old?.fromVectorData && !l.vectorMask) && (!l.realMask || old?.fromVectorData),
    '无法识别复合蒙版，已保留原稿',
  )
  if (old?.fromVectorData) {
    if (m) {
      l.realMask = { ...m }
      delete l.realMask.userMaskDensity
      delete l.realMask.userMaskFeather
    } else {
      if (l.realMask) mark(l, 'removeUserMask')
      delete l.realMask
    }
    l.mask = { ...old, userMaskDensity: m?.userMaskDensity, userMaskFeather: m?.userMaskFeather }
    l.mask = { ...l.mask, ...maskCache(d, l, !!m) }
  } else {
    const v = vectorSettings(old)
    l.mask = m ? { ...v, ...m } : v
  }
  refreshMaskedFill(d, l, old, mark)
  mark(l, 'mask')
}
