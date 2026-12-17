// Source samples (including native process plates) belong to the logical
// document even when a decoder is reached through an embedded-object editor.
const settings = new WeakMap()
export const rasterSettings = (canvas) => settings.get(canvas)
export function rememberRaster(canvas, info) {
  settings.set(canvas, info)
  return canvas
}
export function inheritRaster(doc, canvas) {
  const info = settings.get(canvas)
  if (!info) return doc
  const { warning, ...source } = info
  Object.assign(doc, source)
  if (warning) doc.compatibility.warnings.push(warning)
  if (info.profile) doc.profileChanged = true
  return doc
}
