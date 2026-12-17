// These are executable examples, including the preceding steps needed to
// create targets. Nothing here is evaluated as code. Numeric references in
// an example point only to results of other steps in the same example.
const color = '#e66a43'
const bounds = { x: 18, y: 20, width: 100, height: 72 }
const red = { op: 'rect', ...bounds, color, name: 'Color' }
const blue = { ...red, x: 64, y: 48, name: 'Blue', color: '#3477aa' }
const gold = { ...red, x: 154, y: 98, name: 'Gold', color: '#fbd471' }
const title = {
  op: 'text',
  x: 14,
  y: 90,
  size: 32,
  text: 'Hello',
  name: 'Title',
  font: 'ArialMT',
  color: '#85eac5',
}
const box = { op: 'select', kind: 'ellipse', ...bounds }
const group = { op: 'group', ids: ['$1', '$2'], name: 'Cover' }
const smart = { op: 'convertSmart', id: '$1' }
const blur = { op: 'smartFilter', id: '$2', kind: 'gaussian blur', params: { radius: 2 } }
const mask = { op: 'mask', id: '$1', x: 18, y: 20, width: 60, height: 72 }
const channel = { op: 'channel', action: 'add', name: 'Matte', origin: 'solid', value: 135 }
const points = [
  [30, 40],
  [51, 75],
  [92, 49],
]
const line = [10, 30, 152, 110]
const shape = { op: 'shape', kind: 'rectangle', ...bounds, radius: 15, color }
const typeLayer = { op: 'text', text: 'PS', size: 24, x: 48, y: 75, color: '#fafafa' }
const curve = {
  op: 'adjustment',
  kind: 'curves',
  points: [
    [0, 0],
    [128, 156],
    [255, 255],
  ],
}
const pattern = {
  op: 'pattern',
  action: 'define',
  selection: { x: 9, y: 9, width: 26, height: 26 },
  name: 'Repeat',
}
const sourcePath = 'asset.png'

export const exampleSteps = {
  layer: [{ op: 'layer', name: 'Paint' }],
  targetLayer: [red, { op: 'targetLayer', name: 'Color' }, { op: 'set', id: '$2', opacity: 0.8 }],
  variable: [title, { op: 'variable', action: 'define', id: '$1', name: 'Title', type: 'text' }],
  dataSet: [
    title,
    red,
    { op: 'variable', action: 'define', id: '$1', name: 'Title', type: 'text' },
    { op: 'variable', action: 'define', id: '$2', name: 'Badge', type: 'visibility' },
    { op: 'dataSet', action: 'set', name: 'Morning', values: { Title: 'Sunrise', Badge: false } },
    { op: 'dataSet', action: 'apply', name: 'Morning' },
  ],
  note: [{ op: 'note', action: 'add', x: 65, y: 42, text: 'Check the crop', author: 'Studio' }],
  count: [
    {
      op: 'count',
      action: 'newGroup',
      name: 'Details',
      points: [
        { x: 28, y: 40 },
        { x: 50, y: 90 },
      ],
    },
  ],
  sampler: [red, { op: 'sampler', action: 'add', x: 46, y: 56 }],
  measurement: [
    { op: 'measurement', action: 'scale', scale: { pixels: 100, length: 25, units: 'mm' } },
    {
      op: 'measurement',
      action: 'ruler',
      points: [
        { x: 10, y: 20 },
        { x: 110, y: 20 },
      ],
    },
    { op: 'measurement', action: 'record', kind: 'ruler', label: 'Width' },
  ],
  scaleMarker: [
    { op: 'scaleMarker', length: 50, fontSize: 10, thickness: 2, corner: 'bottom-right', color: '#ffffff' },
  ],
  metadata: [
    {
      op: 'metadata',
      fields: { title: 'Spring', authors: ['Studio'], rating: 5 },
      localized: { title: { 'zh-CN': '春日' } },
      appendKeywords: ['nature'],
      remove: ['gps'],
    },
  ],
  rebuildComposite: [red, { op: 'rebuildComposite' }],
  checkpoint: [
    red,
    { op: 'checkpoint', action: 'mark', name: 'First' },
    blue,
    { op: 'checkpoint', action: 'restore', name: 'First' },
  ],
  duplicate: [red, { op: 'duplicate', id: '$1', name: 'Duplicate' }],
  group: [red, blue, group],
  emptyGroup: [{ op: 'emptyGroup', name: 'Group' }],
  ungroup: [red, blue, group, { op: 'ungroup', ids: ['$3'] }],
  reorder: [red, blue, { op: 'reorder', ids: ['$1'], where: 'above', relativeTo: '$2' }],
  raise: [red, blue, { op: 'raise', id: '$1' }],
  lower: [red, blue, { op: 'lower', id: '$2' }],
  delete: [red, { op: 'delete', id: '$1' }],
  deleteLayers: [red, blue, { op: 'deleteLayers', ids: ['$1', '$2'] }],
  mergeLayers: [red, blue, { op: 'mergeLayers', mode: 'selected', ids: ['$1', '$2'], name: 'Merged' }],
  layerOptions: [red, { op: 'layerOptions', id: '$1', label: 'orange' }],
  set: [red, { op: 'set', id: '$1', name: 'Overlay', opacity: 0.85, blendMode: 'multiply' }],
  blending: [
    red,
    { op: 'blending', id: '$1', blendIf: [{ channel: 'gray', underlying: [0, 16, 196, 250] }] },
  ],
  layerStyle: [
    red,
    { op: 'effect', id: '$1', kind: 'dropShadow', distance: 8, useGlobalLight: true },
    { op: 'layerStyle', action: 'globalLight', angle: 45, altitude: 30 },
    { op: 'layerStyle', action: 'scale', id: '$1', factor: 1.4 },
  ],
  effect: [red, { op: 'effect', id: '$1', kind: 'dropShadow', size: 12, distance: 6, opacity: 0.65 }],
  autoBlend: [red, blue, { op: 'autoBlend', ids: ['$1', '$2'], method: 'panorama', seamless: false }],
  autoAlign: [
    red,
    blue,
    {
      op: 'autoAlign',
      ids: ['$1', '$2'],
      reference: '$1',
      projection: 'reposition',
      controls: [{ id: '$2', reference: '$1', points: [[12, 18, 66, 30]] }],
    },
  ],
  align: [red, blue, { op: 'align', ids: ['$1', '$2'], edge: 'centerY', relative: 'layers' }],
  distribute: [red, blue, gold, { op: 'distribute', ids: ['$1', '$2', '$3'], edge: 'centerX' }],
  move: [red, { op: 'move', id: '$1', x: 60, y: 40 }],
  resizeLayer: [red, { op: 'resizeLayer', id: '$1', ...bounds, width: 148 }],
  transform: [red, { op: 'transform', id: '$1', rotation: 14, copy: true }],
  imageSize: [{ op: 'imageSize', width: 240, height: 150, interpolation: 'bicubic' }],
  canvasSize: [{ op: 'canvasSize', width: 400, height: 280 }],
  rotateCanvas: [{ op: 'rotateCanvas', angle: 90 }],
  crop: [{ op: 'crop', x: 10, y: 10, width: 152, height: 120, deletePixels: false }],
  trim: [{ op: 'trim', basedOn: 'transparent' }],
  revealAll: [{ ...red, x: -20 }, { op: 'revealAll' }],
  guide: [{ op: 'guide', action: 'add', direction: 'horizontal', location: 48 }],
  artboard: [{ op: 'artboard', action: 'create', name: 'Card', x: 0, y: 0, width: 200, height: 160 }],
  slice: [{ op: 'slice', action: 'add', name: 'Badge', ...bounds }],
  comp: [red, { op: 'comp', action: 'add', name: 'Color on' }],
  smartComp: [
    { op: 'comp', action: 'add', name: 'Light' },
    red,
    { op: 'comp', action: 'add', name: 'Accent' },
    { op: 'convertSmart', ids: ['$2'] },
    { op: 'smartComp', id: '$4', index: 0 },
  ],
  frame: [red, blue, { op: 'frame', action: 'fromLayers' }],
  timeline: [
    red,
    { op: 'timeline', action: 'create', fps: 24, duration: 2 },
    { op: 'timeline', action: 'key', id: '$1', kind: 'opacity', time: 1, value: 0.65 },
  ],
  text: [title],
  editText: [title, { op: 'editText', id: '$1', text: 'Studio', color: '#ffaa55', tracking: 35, shape: 'box', boxWidth: 144, fitBox: 'height' }],
  replaceText: [title, { op: 'replaceText', find: 'Hello', replacement: 'World' }],
  replaceFont: [title, { op: 'replaceFont', find: 'ArialMT', replacement: 'Arial-BoldMT' }],
  mapFonts: [title, { op: 'mapFonts', mapping: [{from:'ArialMT',to:'Arial-BoldMT'},{from:'Arial-BoldMT',to:'ArialMT'}] }],
  rect: [red],
  ellipse: [{ ...red, op: 'ellipse' }],
  shape: [shape],
  editShape: [
    shape,
    { op: 'editShape', id: '$1', strokeColor: '#ffffff', strokeEnabled: true, strokeWidth: 4 },
  ],
  vectorMask: [red, { op: 'vectorMask', id: '$1', action: 'set', kind: 'ellipse', ...bounds }],
  path: [
    { op: 'path', action: 'work', kind: 'ellipse', ...bounds },
    { op: 'path', action: 'save', name: 'Ellipse' },
  ],
  image: [{ op: 'image', path: sourcePath, x: 8, y: 6, name: 'Asset' }],
  placeSmart: [{ op: 'placeSmart', path: sourcePath, fit: true }],
  replaceSmart: [red, smart, { op: 'replaceSmart', id: '$2', path: sourcePath, scope: 'instance' }],
  stackMode: [
    red,
    blue,
    { op: 'convertSmart', ids: ['$1', '$2'] },
    { op: 'stackMode', id: '$3', mode: 'median' },
  ],
  convertSmart: [red, { ...smart, bounds: 'layers' }],
  smartToLayers: [
    red,
    blue,
    { op: 'convertSmart', ids: ['$1', '$2'] },
    { op: 'smartToLayers', id: '$3', placement: 'current', keepOriginal: true },
  ],
  rasterSmart: [red, smart, { op: 'rasterSmart', id: '$2' }],
  smartTransform: [red, smart, { op: 'smartTransform', id: '$2', rotation: 12 }],
  editContents: [red, smart, { op: 'editContents', id: '$2', scope: 'instance', ops: [typeLayer] }],
  smartFilter: [red, smart, blur],
  filterMask: [red, smart, blur, { op: 'filterMask', id: '$2', action: 'hideAll' }],
  filter: [red, { op: 'filter', id: '$1', filter: 'grayscale' }],
  pixelFilter: [red, { op: 'pixelFilter', id: '$1', kind: 'gaussian blur', params: { radius: 2 } }],
  copy: [red, { op: 'copy', id: '$1' }, { op: 'paste' }],
  cut: [red, box, { op: 'cut', id: '$1' }, { op: 'paste' }],
  paste: [red, { op: 'copy', id: '$1' }, { op: 'paste' }],
  select: [box, { op: 'select', kind: 'feather', radius: 2 }],
  maskFromSelection: [red, box, { op: 'maskFromSelection', id: '$1' }],
  saveSelection: [box, { op: 'saveSelection', name: 'Oval' }],
  selectionToPath: [box, { op: 'selectionToPath', tolerance: 2 }],
  layerViaSelection: [red, box, { op: 'layerViaSelection', id: '$1' }],
  mask: [red, mask],
  maskOptions: [red, mask, { op: 'maskOptions', id: '$1', density: 0.7, feather: 5 }],
  removeMask: [red, mask, { op: 'removeMask', id: '$1' }],
  invertMask: [red, mask, { op: 'invertMask', id: '$1' }],
  maskStroke: [red, mask, { op: 'maskStroke', id: '$1', points, value: 0, size: 12 }],
  component: [red, { op: 'component', id: '$1', action: 'invert', index: 0 }],
  channel: [channel],
  channelToMask: [red, channel, { op: 'channelToMask', id: '$1', index: 0 }],
  adjustment: [curve],
  editAdjustment: [
    curve,
    {
      op: 'editAdjustment',
      id: '$1',
      kind: 'curves',
      points: [
        [0, 0],
        [128, 100],
        [255, 255],
      ],
    },
  ],
  editCurves: [
    curve,
    {
      op: 'editCurves',
      id: '$1',
      points: [
        [0, 10],
        [255, 240],
      ],
    },
  ],
  colorTable: [
    { op: 'convertMode', mode: 'Indexed', colors: 16, flatten: true },
    { op: 'colorTable', changes: [{ index: 0, color: '#e06134' }] },
  ],
  convertMode: [{ op: 'convertMode', mode: 'Lab', depth: 16 }],
  colorProfile: [{ op: 'colorProfile', action: 'assign', profile: 'srgb' }],
  pattern: [red, pattern],
  patternLayer: [red, pattern, { op: 'patternLayer', patternId: '@last', scale: 1.25, angle: 15 }],
  fill: [red, { op: 'fill', id: '$1', color: '#137c91', preserveAlpha: true }],
  bucket: [red, { op: 'bucket', id: '$1', x: 36, y: 47, color: '#277a73', tolerance: 15 }],
  strokeSelection: [
    red,
    box,
    { op: 'strokeSelection', id: '$1', width: 4, position: 'inside', color: '#196cc7' },
  ],
  gradient: [red, { op: 'gradient', id: '$1', line, color, end: '#162947', preserveAlpha: true }],
  gradientLayer: [{ op: 'gradientLayer', line, color, end: '#153747', name: 'Sunset' }],
  clear: [red, box, { op: 'clear', id: '$1' }],
  stroke: [
    { op: 'layer', name: 'Paint' },
    { op: 'stroke', id: '$1', size: 12, points, color },
  ],
  retouch: [red, { op: 'retouch', id: '$1', kind: 'dodge', size: 35, points, strength: 0.65 }],
  repair: [
    red,
    {
      op: 'repair',
      id: '$1',
      action: 'fill',
      selection: { x: 40, y: 38, width: 12, height: 14 },
      output: 'new',
      seed: 3,
    },
  ],
  contentScale: [red, { op: 'contentScale', id: '$1', width: 82, height: 72 }],
}
