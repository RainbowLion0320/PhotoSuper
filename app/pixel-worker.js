import { carve } from '../core/seam-carving.js'
import { calculateRepair } from '../core/repair-calc.js'

function reader({ data, width, height, left = 0, top = 0 }) {
  function pixel(x, y, p = [0, 0, 0, 0]) {
    const u = x - left,
      v = y - top
    if (u < 0 || u >= width || v < 0 || v >= height) {
      p[0] = p[1] = p[2] = p[3] = 0
    } else {
      const j = 4 * (v * width + u)
      p[0] = data[j]
      p[1] = data[j + 1]
      p[2] = data[j + 2]
      p[3] = data[j + 3] / 255
    }
    return p
  }
  return { pixel }
}

self.onmessage = ({ data: job }) => {
  try {
    if (job.kind === 'contentScale') {
      const plan = carve(job.src, job.params)
      const transfer = [plan.x, plan.y]
        .flatMap((m) => [m.points, m.fixed])
        .filter(Boolean)
        .map((p) => p.buffer)
      self.postMessage({ result: plan }, transfer)
    } else if (job.kind === 'repair') {
      const plan = calculateRepair(
        job.doc,
        job.selection,
        job.o,
        reader(job.base),
        job.source ? reader(job.source) : undefined,
        job.area,
      )
      const transfer = []
      for (const field of plan.fields) {
        delete field.sample
        transfer.push(field.pixels.buffer, field.mask.buffer)
      }
      self.postMessage({ result: plan }, transfer)
    } else throw Error('未知的图像处理操作')
  } catch (e) {
    self.postMessage({ error: e.message })
  }
}
