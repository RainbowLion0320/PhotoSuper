// References address a layer, an artboard or a slice in this document.
// Text, filenames, nested document IDs and colors must never be substituted.
const singles = ['id', 'sourceId', 'boardId', 'above', 'relativeTo', 'sliceId']
const lists = ['ids', 'sliceIds']
export function mapReferences(operation, map) {
  const result = { ...operation }
  if (result.op === 'copy' && result.path) return result
  for (const key of singles) if (result[key] != null) result[key] = map(result[key], key)
  for (const key of lists) if (result[key] != null) result[key] = result[key].map((value) => map(value, key))
  if (result.op === 'dataSet' && result.sourceLayers)
    result.sourceLayers = Object.fromEntries(
      Object.entries(result.sourceLayers).map(([k, v]) => [k, map(v, 'sourceId')]),
    )
  if (result.op === 'autoAlign' || result.op === 'autoBlend') {
    if (result.reference != null) result.reference = map(result.reference, 'reference')
    if (result.controls)
      result.controls = result.controls.map((pair) => ({
        ...pair,
        id: map(pair.id, 'id'),
        reference: map(pair.reference, 'reference'),
      }))
  }
  if (result.op === 'smartFilter' && result.from != null) result.from = map(result.from, 'from')
  return result
}
export function appendOperations(original, steps) {
  if (!Array.isArray(original) || !Array.isArray(steps)) throw Error('请输入操作数组。')
  const shift = (v) =>
    typeof v === 'string' && /^\$[1-9]\d*$/.test(v) ? '$' + (Number(v.slice(1)) + original.length) : v
  return [...original, ...steps.map((o) => mapReferences(o, shift))]
}

// Some commands prepare pixel data just before applying an edit. Keep the
// portable request out of JSON, image records and the saved execution result.
const source = Symbol('PhotoSuper command')
export function rememberRequest(prepared, request) {
  if (prepared !== request) prepared[source] = request
  return prepared
}
export function replayRequest(step) {
  return step[source] || step
}
