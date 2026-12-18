// PhotoCraft only receives a copy of a small RGBA window. It never touches
// the document, file system, or model service. See scripts/photocraft.
import { check, number } from './surface.js'
import { detectionPixels } from './selection-input.js'
import { packedSelection, rectangleSelection } from './selection-mask.js'

export function objectDetector(bytes) {
  let compiled
  return async ({ kind, pixels, width, height, rect }) => {
    number(width, 2, 2048, true)
    number(height, 2, 2048, true)
    check(pixels?.length === 4 * width * height, '识别图像尺寸有误')
    compiled ??= WebAssembly.compile(bytes)
    // Do not keep the scratch buffers of a large GrabCut graph alive.
    const { exports: api } = await WebAssembly.instantiate(await compiled)
    const ptr = api.buffer(width, height)
    check(ptr, '无法分配识别画面')
    new Uint8Array(api.memory.buffer, ptr, pixels.length).set(pixels)
    if (kind === 'erase') {
      check(api.erase(width, height), '周围没有足够的参考纹理，试着缩小选区或使用 AI 重绘')
      return { data: new Uint8ClampedArray(api.memory.buffer, ptr, pixels.length).slice(), width, height }
    }
    const ok = api.select(width, height, ...rect)
    check(ok, '没找到明确的对象，请把框画到物体外沿，或直接使用原选区')
    // The cut can grow memory, so reacquire the buffer after calling select.
    const mask = new Uint8ClampedArray(api.memory.buffer, ptr, width * height).slice()
    return { mask, width, height }
  }
}

export async function craftSelection(doc, image, o, provider) {
  check(provider?.offline, '未加载 PhotoCraft 对象识别')
  const point = o.width == null && o.height == null
  const box = point ? { x: 0, y: 0, width: doc.width, height: doc.height } : rectangleSelection(doc, o)
  check(box && box.width >= 2 && box.height >= 2, '请在画布内框选对象')
  // Match the 15% background ring used by PhotoCraft. Do not sample unrelated parts of a large file.
  const pad = point ? 0 : Math.max(8, Math.ceil(Math.max(box.width, box.height) * .15) + 1)
  const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad)
  const width = Math.min(doc.width, box.x + box.width + pad) - x
  const height = Math.min(doc.height, box.y + box.height + pad) - y
  // The editor can read a single rectangle directly. Avoid allocating an
  // entire second copy of a large canvas for a small object.
  const window = image.getContext ? image.getContext('2d').getImageData(x,y,width,height) : null
  const request = detectionPixels(window || image, 'photocraft', window ? null : { x, y, width, height })
  const data = window?.data || image.data
  const w = request.width, h = request.height
  const sx = w / width, sy = h / height
  const dx = Math.round((box.x - x) * sx), dy = Math.round((box.y - y) * sy)
  request.rect = point
    ? [Math.floor(number(o.x, 0, doc.width - 1, true) * sx), Math.floor(number(o.y, 0, doc.height - 1, true) * sy), 0, 0]
    : [dx, dy, Math.min(w - dx, Math.round(box.width * sx)), Math.min(h - dy, Math.round(box.height * sy))]
  check(point || (request.rect[2] >= 2 && request.rect[3] >= 2), '请用更宽的选框')
  const cut = await provider.offline(request)
  check(!provider.obsolete, '识别已取消')
  check(cut?.mask?.length === w*h && cut.width === w && cut.height === h, '识别数据尺寸不符')
  // Bilinear reconstruction stays inside the original rectangle, even when
  // the detector saw a reduced copy. Never select transparent padding.
  const mask = new Uint8ClampedArray(box.width * box.height)
  let peak = 0
  for (let j = 0, i = 0; j < box.height; j++) {
    const v = Math.min(h-1, Math.max(0, (box.y-y+j+.5)*sy-.5)), a = Math.floor(v)
    const top = w*a, bottom = w*Math.min(a+1,h-1)
    let off = (window ? (box.y-y+j)*width + box.x-x : (box.y+j)*doc.width + box.x)*4 + 3
    for (let k = 0; k < box.width; k++, i++, off += 4) {
      const u = Math.min(w-1, Math.max(0,(box.x-x+k+.5)*sx-.5)), b = Math.floor(u), c = Math.min(b+1,w-1)
      const l = cut.mask[top+b] + (cut.mask[bottom+b]-cut.mask[top+b])*(v-a)
      const r = cut.mask[top+c] + (cut.mask[bottom+c]-cut.mask[top+c])*(v-a)
      mask[i] = Math.min(data[off], l + (r-l)*(u-b))
      peak = Math.max(peak, mask[i])
    }
  }
  check(peak >= 128, '框内没有明显对象，请调整选区')
  return packedSelection(doc, { ...box, mask })
}
