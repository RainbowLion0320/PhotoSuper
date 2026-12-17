// Raw streams must stay out of inspection JSON and external operation data.
// A history snapshot shares its normalized PSD buffer with its original.
const streams = new WeakMap()
export const rememberTiff = (psd, bytes) => streams.set(psd, bytes)
export const tiffSource = (doc) => doc.tiff && streams.get(doc.original)
export const nativeTiff = (doc) => !doc.dirty && tiffSource(doc)
