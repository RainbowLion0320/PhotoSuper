// Explicit placement settings on the SoLd record. Retain unknown codes
// on untouched objects. The saved raster remains authoritative on open.
const cropNames = ['bounding', 'media', 'crop', 'bleed', 'trim', 'art']
export function placementBox(crop = 0) {
  return cropNames[crop] || 'crop'
}
export function pdfCrop(box = 'crop') {
  return cropNames.indexOf(box)
}
