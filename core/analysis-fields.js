import { z } from 'zod'
import { check } from './surface.js'

const coord = z.number().min(-1e7).max(1e7)
const xy = { x: coord.optional(), y: coord.optional() }
const point = z.strictObject({ x: coord, y: coord })
const index = z.int().min(0).max(99999).optional()
const color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .optional()
const text = (n) =>
  z
    .string()
    .max(n)
    .refine((s) => !/[\0\ud800-\udfff]/u.test(s), '文字包含无效字符')
export const scaleSchema = z.strictObject({
  pixels: z.number().min(0.000001).max(1e9),
  length: z.number().min(1e-12).max(1e12),
  units: text(32).refine((s) => s.trim().length > 0 && !/[\r\n\t]/.test(s)),
})
const feature = {
  threshold: z.int().min(1).max(255).optional(),
  minPixels: z.int().min(1).max(40000000).optional(),
  maxPixels: z.int().min(1).max(40000000).optional(),
  connectivity: z.literal([4, 8]).optional(),
}
const diameter = z
  .int()
  .min(1)
  .max(101)
  .refine((v) => v % 2 === 1, '请使用奇数直径')
  .optional()
const kinds = ['ruler', 'selection', 'count', 'sampler']
export const analysisFields = {
  note: {
    action: z.enum(['add', 'set', 'delete', 'clear']),
    index,
    ...xy,
    text: text(262144).optional(),
    author: text(255).optional(),
    name: text(255).optional(),
    date: text(255).optional(),
    color,
    open: z.boolean().optional(),
    popup: z
      .strictObject({
        x: coord,
        y: coord,
        width: z.int().positive().max(65535),
        height: z.int().positive().max(65535),
      })
      .optional(),
  },
  count: {
    action: z.enum([
      'newGroup',
      'setGroup',
      'deleteGroup',
      'moveGroup',
      'add',
      'move',
      'delete',
      'clear',
      'fromSelection',
      'clearAll',
    ]),
    group: index,
    index,
    to: index,
    name: text(255).optional(),
    color,
    size: z.int().min(1).max(10).optional(),
    fontSize: z.int().min(8).max(72).optional(),
    visible: z.boolean().optional(),
    ...xy,
    points: z.array(point).min(1).max(10000).optional(),
    ...feature,
  },
  sampler: {
    action: z.enum(['add', 'set', 'delete', 'clear']),
    index,
    ...xy,
    colorSpace: z.int().min(-1).max(32767).optional(),
    depth: z.int().min(-1).max(32767).optional(),
  },
  measurement: {
    action: z.enum(['ruler', 'clearRuler', 'scale', 'resetScale', 'record', 'delete', 'clearLog', 'rename']),
    scale: scaleSchema.optional(),
    points: z.array(point).min(2).max(3).optional(),
    kind: z.enum(kinds).optional(),
    label: text(255).optional(),
    date: text(64).optional(),
    document: text(255).optional(),
    index,
    diameter,
    histogram: z.boolean().optional(),
    ...feature,
  },
}
export const measureFields = {
  kind: z.enum(['overview', 'notes', 'log', ...kinds]).optional(),
  points: z.array(point).min(1).max(256).optional(),
  scale: scaleSchema.optional(),
  diameter,
  histogram: z.boolean().optional(),
  ...feature,
}
const schemas = Object.fromEntries(
  Object.entries(analysisFields).map(([k, fields]) => [k, z.strictObject({ op: z.literal(k), ...fields })]),
)
export function analysisEdit(op) {
  const parsed = schemas[op.op].safeParse(op)
  if (!parsed.success) {
    const e = parsed.error.issues[0]
    throw Error('分析工具 ' + e.path.join('.') + ' · ' + e.message)
  }
  return parsed.data
}
const vector = z.array(z.number()).max(256)
const value = z.union([z.number(), z.boolean(), text(8192), vector])
const record = z.strictObject({
  label: text(255),
  date: text(64),
  document: text(255),
  scale: scaleSchema,
  row: z.record(z.string().regex(/^[a-zA-Z]{1,36}$/), value),
})
const saved = z.strictObject({
  version: z.literal(1),
  scale: scaleSchema.optional(),
  ruler: z.array(point).min(2).max(3).optional(),
  log: z.array(record).max(20000).optional(),
})
export function checkMeasurementRecord(data) {
  const result = saved.safeParse(data)
  check(result.success, '测量记录结构无效，保留原数据')
  return result.data
}
