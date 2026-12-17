// Native count, annotation and sampler data remain separate from the
// application-specific log. Preserve unrecognized Adobe scale records.
// Plugin resources have a four-character private signature. Never replace
// any other owner's payload even if it was assigned the same ID.
import { check } from './surface.js'
import { scanPSD, replaceGlobalBlocks } from './preserve.js'
import { resources, replaceResources, signature } from './resources.js'
import { concatBytes as join } from './channel-bytes.js'
import { readAnnotations, annotationBlock, noteSummary } from './annotation-record.js'
import { readCountRecords, writeCountRecords, readSamplers, writeSamplers } from './count-record.js'
import { checkMeasurementRecord } from './analysis-fields.js'
import { defaultScale } from './measurements.js'
import { documentData, storeDocumentData } from './document-data.js'

const magic = signature('PsML\0PhotoSuper\0')
const isLog = (r) => r.id >= 4000 && r.id <= 4999 && magic.every((b, i) => r.payload[i] === b)
const cap = 16 * 1024 * 1024
function logBytes(d) {
  const { measureScale: scale, rulerPoints: ruler, measureLog: log } = d
  if (!scale && !ruler && !log?.length) return null
  const bytes = new TextEncoder().encode(
    JSON.stringify({ version: 1, scale, ruler, log: log?.length ? log : undefined }),
  )
  check(bytes.length + magic.length <= cap, '测量记录超过 16 MiB，请导出并精简日志')
  return join([magic, bytes])
}
export function loadAnalysis(d, bytes, scan, warn) {
  if (!scan) return
  const rows = resources(bytes, scan).filter((r) => r.standard)
  const find = (id) => rows.filter((r) => r.id === id)
  function read(key, title, fn) {
    try {
      fn()
    } catch (e) {
      const message = title + '无法安全解读，保留原记录 · ' + e.message
      ;(d.analysisProtected ??= {})[key] = message
      warn(message)
    }
  }
  read('note', '注释', () => {
    const blocks = scan.globalBlocks.filter((b) => b.key === 'Anno')
    if (!blocks.length) return
    check(blocks.length === 1, '存在多个注释块')
    const [b] = blocks
    const { notes, tail } = readAnnotations(bytes.subarray(b.data, b.end))
    d.notes = notes
    d.noteSource = { tail, large: b.large }
  })
  read('count', '计数', () => {
    const entries = find(1080)
    if (!entries.length) return
    check(entries.length === 1, '存在多个计数表')
    const { groups } = readCountRecords(entries[0].payload)
    d.countGroups = groups
    d.countSource = { bytes: entries[0].payload }
  })
  read('sampler', '颜色取样器', () => {
    const source = {}
    for (const id of [1038, 1073]) {
      const entries = find(id)
      if (!entries.length) continue
      check(entries.length === 1, '存在重复取样记录')
      source[id] = readSamplers(entries[0].payload, id === 1038)
    }
    const preferred = source[1073] || source[1038]
    if (!preferred) return
    if (source[1073] && source[1038]) {
      const a = source[1073].samples,
        b = source[1038].samples
      check(
        a.length === b.length &&
          a.every((v, i) => Math.abs(v.x - b[i].x) <= 1 / 16 && Math.abs(v.y - b[i].y) <= 1 / 16),
        '新旧采样点不一致',
      )
    }
    d.samplers = preferred.samples
    d.samplerSource = source
  })
  if (find(1074).length) d.nativeMeasureScale = true
  read('measurement', '测量数据', () => {
    const entries = rows.filter(isLog)
    const [r] = entries
    const payload = r?.payload ?? documentData(bytes, scan, 'measurementLog')
    if (!payload) return
    check(entries.length <= 1 && (!r || find(r.id).length === 1) && payload.length <= cap, '重复或超大的测量数据')
    check(magic.every((b, i) => payload[i] === b), '测量数据标识无效')
    const data = checkMeasurementRecord(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload.subarray(magic.length))),
    )
    d.measureScale = data.scale
    d.rulerPoints = data.ruler
    d.measureLog = data.log
  })
}
export function saveAnalysis(d, bytes) {
  const changed = d.analysisChanged || {}
  if (!changed.measurement && (d.measureScale || d.rulerPoints || d.measureLog?.length)) {
    // On the first actual edit of a pre-mirror file, copy its exact resource
    // instead of re-encoding the log. Do not touch foreign generator settings.
    const scan = scanPSD(bytes)
    if (!scan.globalKeys.includes('extn')) {
      const row = resources(bytes, scan).find((r) => r.standard && isLog(r))
      if (row) bytes = storeDocumentData(bytes, 'measurementLog', row.payload)
    }
  }
  if (!d.analysisChanged) return bytes
  const edits = new Map()
  if (changed.count) edits.set(1080, writeCountRecords(d.countGroups, d.countSource))
  if (changed.sampler) {
    const old = d.samplerSource || {}
    if (old[1038]) edits.set(1038, writeSamplers(d.samplers, old[1038], true))
    if (!old[1038] || old[1073]) edits.set(1073, writeSamplers(d.samplers, old[1073]))
  }
  if (changed.measurement) {
    const rows = resources(bytes, scanPSD(bytes)).filter((r) => r.standard)
    const log = logBytes(d)
    let id = rows.find(isLog)?.id
    if (id == null && log) {
      const used = new Set(rows.map((r) => r.id))
      for (let i = 4999; i >= 4001; i--)
        if (!used.has(i)) {
          id = i
          break
        }
      check(id, '没有空闲的测量日志资源位置')
    }
    if (id != null) edits.set(id, log)
    bytes = storeDocumentData(bytes, 'measurementLog', log)
  }
  if (edits.size) bytes = replaceResources(bytes, scanPSD(bytes), edits)
  if (changed.note)
    bytes = replaceGlobalBlocks(bytes, new Map([['Anno', annotationBlock(d.notes, d.noteSource)]]))
  return bytes
}
const point = ({ x, y }) => ({ x, y })
const sample = ({ x, y, colorSpace, depth }) => ({ x, y, colorSpace, depth })
export function analysisSummary(d, full = false) {
  const groups = d.countGroups || []
  if (
    !full &&
    !d.notes?.length &&
    !groups.length &&
    !d.samplers?.length &&
    !d.measureLog?.length &&
    !d.rulerPoints &&
    !d.measureScale &&
    !d.nativeMeasureScale &&
    !d.analysisProtected
  )
    return
  return {
    notes: (d.notes || []).map((n, i) =>
      full
        ? { index: i, ...noteSummary(n, true) }
        : { index: i, kind: n.kind, x: n.x, y: n.y, color: n.color },
    ),
    count: groups.reduce((sum, g) => sum + g.points.length, 0),
    groups: groups.map((g, index) => ({
      index,
      name: g.name,
      visible: g.visible,
      size: g.size,
      fontSize: g.fontSize,
      color: g.color,
      count: g.points.length,
      points: full ? g.points.map(point) : undefined,
    })),
    samplers: (d.samplers || []).map(sample),
    scale: d.measureScale || defaultScale,
    nativeScalePreserved: d.nativeMeasureScale,
    ruler: d.rulerPoints,
    logRows: d.measureLog?.length || 0,
    protected: d.analysisProtected,
  }
}
const canonical = (v) =>
  JSON.stringify(v, (_, x) =>
    x && !Array.isArray(x) && typeof x === 'object'
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, x[k]]),
        )
      : x,
  )
export function verifyAnalysis(d, copy) {
  if (
    !d.analysisChanged &&
    !d.notes?.length &&
    !d.countGroups?.length &&
    !d.samplers?.length &&
    !d.measureLog?.length &&
    !d.rulerPoints &&
    !d.measureScale
  )
    return
  const before = analysisSummary(d, true),
    after = analysisSummary(copy, true)
  for (const k of ['notes', 'groups', 'samplers', 'scale', 'ruler', 'logRows']) {
    check(canonical(before[k]) === canonical(after[k]), '测量数据回读不一致 · ' + k)
  }
  if (before.logRows) check(canonical(d.measureLog) === canonical(copy.measureLog), '测量日志回读不一致')
}
