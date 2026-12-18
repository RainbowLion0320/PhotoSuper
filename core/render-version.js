// VersionInfo identifies the reader that produced the embedded preview.
// Apply historical rounding only when the writer provided that hint.
export const float2026 = (doc) =>
  doc?.depth === 32 && doc.mode === 'RGB' && doc.versionInfo?.readerName === 'Adobe Photoshop 2026'
export const throughCS5 = (reader) => /^Adobe Photoshop CS[345](?:\.\d+)?$/.test(reader)
export const throughCC2017 = (reader) =>
  /^Adobe Photoshop (CS[3-6]|CC(?: 201[4-7])?)(?:\.\d+)?$/.test(reader)
export const throughCC2018 = (reader) =>
  throughCC2017(reader) || /^Adobe Photoshop CC 2018(?:\.\d+)?$/.test(reader)
