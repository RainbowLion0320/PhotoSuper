// Photoshop re-opens a smart object's child layers when transforming it or
// changing layer comps. A cached placement alone cannot protect unsupported
// adjustments. Give it ordinary native-depth preview layers for those paths,
// plus one hidden, lossless smart object containing the actual editable file.
import crc32 from 'pako/lib/zlib/crc32.js'
import { check } from './surface.js'
import { applyOperation, emptyDocument, saveDocument, snapshot } from './document.js'
import { verifySaved } from './audit.js'
import { smartCanvas } from './smart-pixels.js'
import { straightData } from './precision.js'
import { editedPlanes, separatedMode } from './process-pixels.js'
import { captureLayer } from './layer-comps.js'
import { markAdjustmentObject, adjustmentSource } from './adjustment-source.js'

const byteView = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength)
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])
function snapshots(doc) {
  const cache = new Map()
  return (canvas, name, hidden) => {
    // Do not compare screen RGB to deduplicate HDR, Lab or CMYK versions.
    const rgba = straightData(canvas)?.data
    check(rgba, '缺少原始合成样本')
    const data = [rgba, ...(editedPlanes(canvas, doc) || [])].map(byteView)
    const key = data.reduce((h, a) => crc32(h, a, a.length, 0), 0)
    const bucket = cache.get(key) || []
    for (const prev of bucket)
      if (prev.data.length === data.length && data.every((a, i) => same(a, prev.data[i]))) return prev.layer
    const row = { op: 'image', name, canvas }
    applyOperation(doc, row)
    const layer = doc.layers.at(-1)
    layer.hidden = hidden
    bucket.push({ data, layer })
    cache.set(key, bucket)
    return layer
  }
}

function addPreviews(wrapper, source, base) {
  const remember = snapshots(wrapper)
  remember(base, '当前画面', false)
  if (!source.layerComps?.list.length) return
  const list = [],
    versions = new Map()
  for (const c of source.layerComps.list) {
    const version = snapshot(source)
    applyOperation(version, { op: 'comp', action: 'apply', compId: c.id })
    const name = '图层复合 ' + (list.length + 1)
    const preview = remember(smartCanvas(version), name, true)
    versions.set(c.id, preview.id)
    list.push({ id: c.id, name: c.name, capturedInfo: 1, expanded: false })
    check(wrapper.layers.length * (list.length + 1) <= 300000, '图层复合预览超过容量，请减少副本中的版本数量')
    check(
      wrapper.width * wrapper.height * 4 * (wrapper.depth / 8) * wrapper.layers.length <= 600 * 1024 * 1024,
      '复合预览超出图层读回容量，请分批生成副本',
    )
  }
  wrapper.layerComps = { list }
  wrapper.compIndexChanged = true
  for (const layer of wrapper.layers) {
    layer.compStates = { 0: captureLayer(layer) }
    for (const c of list)
      layer.compStates[c.id] = { enabled: versions.get(c.id) === layer.id, offset: { x: 0, y: 0 } }
    layer.fields.push('compData')
  }
}

export function adjustmentObject(source) {
  const original = saveDocument(source)
  const editable = verifySaved(source, original)
  check(editable.compatibility.editable && !editable.missingLayers, '无法完整读回调整源稿')
  const { width, height, depth, mode, psb, resolution, profile, untagged, workingProfile } = editable
  const wrapper = {
    ...emptyDocument(width, height),
    depth,
    mode,
    psb,
    resolution,
    profile,
    untagged,
    workingProfile,
    profileChanged: !!(profile || untagged),
  }
  // The merged CMYK/Lab image was rounded over white. Building the
  // placement from it would unmatte the same pixels before compositing
  // with the upper layers. Keep straight samples from the source stack.
  const canvas = smartCanvas(separatedMode(source) ? source : editable)
  applyOperation(wrapper, {
    op: 'placeSmart',
    canvas,
    data: original,
    name: '调整源稿 · 请用 PhotoSuper 编辑',
    filename: 'Source.' + (psb ? 'psb' : 'psd'),
    fit: false,
    x: 0,
    y: 0,
    resolution,
  })
  wrapper.layers[0].hidden = true
  addPreviews(wrapper, editable, canvas)
  const data = markAdjustmentObject(saveDocument(wrapper))
  const reopened = verifySaved(wrapper, data)
  check(
    reopened.layers[0]?.hidden && reopened.layers[0].placedLayer && same(original, adjustmentSource(data)),
    '兼容副本未能保留隐藏的调整源稿',
  )
  return { data, canvas, psb, resolution, editable, previews: wrapper.layers.length - 1 }
}
