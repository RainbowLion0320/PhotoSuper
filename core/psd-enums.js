import descriptors from 'ag-psd/dist/descriptor.js'
import helpers from 'ag-psd/dist/helpers.js'

// The action string ID "none" maps to the case-sensitive four-character
// ID "None". Translate just the comp/frame reset enum in the temporary
// codec descriptors. Original metadata and unrelated enums stay untouched.
function stateKnockouts(desc, from, to) {
  const rows = desc?.LaSt ?? desc?.layerSettings
  if (Array.isArray(rows))
    for (const row of rows)
      if (row?.blendOptions?.knockout === from) row.blendOptions.knockout = to
  return desc
}

// A descriptor sometimes uses a layer's 4-byte blend key instead of the
// usual action descriptor ID. Keep aliases scoped to this synchronous call.
// Do not alter the original file or search through opaque embedded payloads.
export function withEnums(callback) {
  const { BlnM, GrdT } = descriptors
  const read = descriptors.readVersionAndDescriptor
  const write = descriptors.writeVersionAndDescriptor
  descriptors.readVersionAndDescriptor = (...args) =>
    stateKnockouts(read(...args), 'knockout.None', 'knockout.none')
  descriptors.writeVersionAndDescriptor = (writer, name, id, desc, root) => {
    if (root === descriptors.layerStateRoot) stateKnockouts(desc, 'knockout.none', 'knockout.None')
    return write(writer, name, id, desc, root)
  }
  const blend = BlnM.decode,
    gradient = GrdT.decode,
    encode = GrdT.encode
  BlnM.decode = (value) => {
    if (value?.startsWith('BlnM.') && Object.hasOwn(helpers.toBlendMode, value.slice(5)))
      return helpers.toBlendMode[value.slice(5)]
    return blend(value)
  }
  GrdT.decode = (value) => (value === 'GrdT.shapeburst' ? 'shapeburst' : gradient(value))
  GrdT.encode = (value) => (value === 'shapeburst' ? 'GrdT.shapeburst' : encode(value))
  try {
    return callback()
  } finally {
    descriptors.readVersionAndDescriptor = read
    descriptors.writeVersionAndDescriptor = write
    BlnM.decode = blend
    GrdT.decode = gradient
    GrdT.encode = encode
  }
}
