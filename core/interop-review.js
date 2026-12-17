import { strToU8, strFromU8, zipSync } from 'fflate'
import { check, surface } from './surface.js'
import { pagePathPoints } from './type-path.js'
import { flatten, openDocument } from './document.js'
import { scanPSD } from './preserve.js'
import { originalPlane } from './channels.js'
import { compareStackControls } from './interop-stack.js'
import { verifyContent, scaleProbe } from './interop-content.js'
import { compareCanvases } from './difference.js'
import { typeOptions } from './text-style.js'
import {
  evidence,
  fixture,
  fixtureName,
  manifest,
  proofEdit,
  adler,
  properties,
  rotationProbe,
} from './interop.js'

const normalize = (v) => String(v ?? '').slice(0, 250)
const required = ['open', 'edit', 'save', 'reopen', 'persist', 'resume']
const readJSON = (bytes) => JSON.parse(strFromU8(bytes).replace(/^\uFEFF/, ''))
const key = (f) => f.replace(/\.[^.]+$/, '')
const same = (a, b) =>
  properties.filter((k) => a[k] !== b[k]).map((k) => ({ key: k, expected: a[k], actual: b[k] }))
export function returnArchive(jsx, entries) {
  check(entries.length, '还没有可返回的文件')
  const files = { 'Run.jsx': strToU8(jsx) }
  const list = []
  for (const { name, bytes } of entries) {
    const meta = fixture(name, bytes)
    check(meta.file !== 'origin.psb', '对照稿扩展名无效')
    files['cases/' + name] = bytes
    list.push(meta)
  }
  files['suite.tsv'] = strToU8(manifest(list, 'return'))
  return zipSync(files, { level: 4 })
}
function diffDetails(m) {
  const name = m?.key || m
  return (
    normalize((m.stage ? m.stage + '.' : '') + name) +
    (typeof m.expected !== 'undefined' ? ' ' + normalize(m.expected) + ' → ' + normalize(m.actual) : '')
  )
}
export function validateReport(raw) {
  check(
    raw?.schema === 1 &&
      ['outbound', 'return'].includes(raw.phase) &&
      Array.isArray(raw.rows) &&
      raw.rows.length > 0 &&
      raw.rows.length <= 64,
    '请选含 PhotoSuper 验收报告的单次运行目录',
  )
  check(typeof raw.photoshop === 'string' && typeof raw.system === 'string', '报告缺少 Photoshop 版本信息')
  const seen = new Set()
  for (const r of raw.rows) {
    check(
      r &&
        typeof r.file === 'string' &&
        fixtureName.test(r.file) &&
        !seen.has(r.file) &&
        r.phase === raw.phase,
      '报告文件名或阶段无效',
    )
    check(
      r.steps && Array.isArray(r.differences) && Array.isArray(r.unchecked) && Number.isInteger(r.adler),
      '验收记录缺少步骤',
    )
    seen.add(r.file)
  }
  return raw
}
function isEdited(r, expected) {
  return (
    !r.error &&
    !r.closeError &&
    r.stage === 'done' &&
    required.every((k) => r.steps[k] === true) &&
    (!rotationProbe(expected.mode) || r.steps.rotate === true) &&
    (!expected.typeTarget || r.steps.type === true) &&
    (!expected.smartTarget || r.steps.smart === true) &&
    (!expected.comps || r.steps.comp === true)
  )
}
// Rotation is reversible without interpolation at a quarter-turn. Compare
// the native channel and ink records instead of an RGB screenshot.
export function compareQuarterTurn(a, b) {
  const x = scanPSD(a.original),
    y = scanPSD(b.original)
  if (
    a.mode !== b.mode ||
    x.depth !== y.depth ||
    x.width !== y.height ||
    x.height !== y.width ||
    x.channels !== y.channels
  )
    return ['rotation']
  const issues = []
  const info = a.original.subarray(30, x.resources),
    out = b.original.subarray(30, y.resources)
  if (info.length !== out.length || info.some((v, i) => v !== out[i])) issues.push('colorModeData')
  const plates = (d) => (d.plates ?? []).map((p) => [p.name, p.kind, p.color, p.opacity])
  if (JSON.stringify(plates(a)) !== JSON.stringify(plates(b))) issues.push('plate metadata')
  for (let c = 0; c < x.channels; c++) {
    const before = originalPlane(a.original, x, c),
      after = originalPlane(b.original, y, c)
    for (let i = 0; i < before.length; i++) {
      const j = (i % x.width) * x.height + x.height - 1 - Math.floor(i / x.width)
      if (before[i] !== after[j]) {
        issues.push('channel ' + (c + 1) + ' pixels')
        break
      }
    }
  }
  return issues
}
function compareLayer(a, b) {
  const issues = []
  const before = flatten(a.layers),
    after = flatten(b.layers)
  const byID = new Map(after.filter((l) => l.nativeId).map((l) => [l.id, l]))
  for (const [i, l] of before.entries()) {
    const id = l.nativeId && byID.get(l.id)
    const name = l.name === 'Probe' ? 'PS-Verified' : l.name
    const o = id?.name === name ? id : after[i]
    const prefix = 'layer ' + (i + 1) + ' '
    if (!o || o.name !== name) issues.push(prefix + 'name')
    if (!o || l.type !== o.type) {
      issues.push(prefix + 'type')
      continue
    }
    if (l.text) {
      const old = l.text.text + (l.name === 'TypeTarget' ? ' P' : '')
      if (old.replace(/\r/g, '\n') !== o.text?.text?.replace(/\r/g, '\n')) issues.push(prefix + 'text')
      if (l.text.textPath?.data?.type === 2) {
        const path = l.text.textPath
        const saved = o.text?.textPath
        const sameValues = (a, b) => a?.length === b?.length && a?.every((v, j) => Math.abs(v - b[j]) < 0.001)
        if (saved?.data?.type !== 2 ||
            !sameValues(path.bezierCurve?.controlPoints, saved.bezierCurve?.controlPoints) ||
            !sameValues(path.data.textRange, saved.data.textRange) ||
            !!path.data.pathData?.reversed !== !!saved.data.pathData?.reversed) issues.push(prefix + 'path')
        if (!sameValues(pagePathPoints(l.text), pagePathPoints(o.text)))
          issues.push(prefix + 'path position')
        if (!o.text || Math.abs(typeOptions(l.text).size - typeOptions(o.text).size) > 0.01)
          issues.push(prefix + 'font size')
      }
    }
    if (l.name === 'Probe' && Math.abs(o.opacity - 0.64) > 0.005) issues.push(prefix + 'opacity')
    if (l.placedLayer) {
      if (!o.placedLayer || l.placedLayer.filter?.list?.length !== o.placedLayer.filter?.list?.length)
        issues.push(prefix + 'smart')
    }
    if (l.name !== 'Probe' && Math.abs((l.opacity ?? 1) - (o.opacity ?? 1)) > 1 / 255)
      issues.push(prefix + 'opacity')
    if (!!l.hidden !== !!o.hidden) issues.push(prefix + 'visibility')
    if (l.blendMode !== o.blendMode) issues.push(prefix + 'blendMode')
    if (!!l.clipping !== !!o.clipping) issues.push(prefix + 'clipping')
    if (!!l.effects !== !!o.effects) issues.push(prefix + 'effects')
  }
  if (!after.some((l) => l.name === 'PS-Verified')) issues.push('marker')
  return issues
}

// A power loss, a warning or a host failure can interrupt the run. An
// interrupted result explicitly accounts for every untested document.
export async function recoverReport(load) {
  const session = readJSON(await load('checks/session.json', 65536))
  check(
    session?.schema === 1 &&
      ['outbound', 'return'].includes(session.phase) &&
      Array.isArray(session.expected) &&
      session.expected.length > 0 &&
      session.expected.length <= 64,
    '中断记录缺少本次运行清单',
  )
  const report = {
    schema: 1,
    phase: session.phase,
    photoshop: session.photoshop,
    system: session.system,
    progress: 'interrupted',
    rows: [],
  }
  if (session.phase === 'outbound') {
    try {
      report.origin = readJSON(await load('checks/origin.json', 262144))
    } catch {}
    try {
      report.stacks = readJSON(await load('checks/native-stacks.json', 65536))
    } catch {}
  }
  for (const spec of session.expected) {
    check(
      typeof spec?.file === 'string' && fixtureName.test(spec.file) && Number.isInteger(spec.adler),
      '中断记录中的文件名或校验值无效',
    )
    try {
      const entry = readJSON(await load('checks/' + spec.file + '.json', 262144))
      check(entry.file === spec.file && entry.adler === spec.adler, '不是同一轮测试')
      validateReport({ ...report, rows: [entry] })
      report.rows.push(entry)
    } catch {
      report.rows.push({
        file: spec.file,
        phase: session.phase,
        adler: spec.adler,
        stage: 'interrupted',
        steps: {},
        differences: [],
        unchecked: ['unfinished'],
        error: { message: '中断前未记录此项，需重新运行' },
      })
    }
  }
  return validateReport(report)
}

// Read only known relative paths below the chosen run. A report is data,
// never a source of executable scripts, operations or arbitrary filenames.
export async function reviewRun({
  load,
  decode,
  progress = () => {},
  visual = () => {},
  beforeReturn = proofEdit,
  interrupted = false,
}) {
  const report = interrupted
    ? await recoverReport(load)
    : validateReport(readJSON(await load('report.json', 4 * 1024 * 1024)))
  const rows = [],
    edits = []
  const outbound = report.phase === 'outbound'
  let editable = 0,
    changed = 0,
    structural = 0,
    unresolved = 0,
    measured = 0
  async function accept(name, data, row) {
    try {
      const bytes = beforeReturn(data, name)
      fixture(name, bytes)
      edits.push({ name, bytes })
      row.prepared = true
    } catch (e) {
      row.returnError = normalize(e.message)
    }
  }
  for (const [i, r] of report.rows.entries()) {
    await progress(r.file, i, report.rows.length)
    const row = {
      file: r.file,
      adler: r.adler,
      stage: normalize(r.stage),
      steps: Object.fromEntries(required.map((k) => [k, r.steps[k] === true])),
      resumed: false,
      issues: r.differences.map(diffDetails),
      unchecked: r.unchecked.map(normalize),
      psError: normalize(r.error?.message || r.closeError?.message),
      hostErrorCode: r.error?.number,
      hostErrorLine: r.error?.line,
    }
    rows.push(row)
    try {
      if (r.stage === 'interrupted') continue
      const input = await load('inputs/' + r.file)
      check(adler(input) === r.adler, '输入副本与 Photoshop 记录不匹配')
      const d = openDocument(input),
        expected = evidence(d)
      row.expected = expected
      for (const [name, needed] of [
        ['rotate', rotationProbe(d.mode)],
        ['type', expected.typeTarget],
        ['smart', expected.smartTarget],
        ['comp', expected.comps],
      ])
        if (needed) row.steps[name] = r.steps[name] === true
      row.resumed = isEdited(r, expected)
      if (row.resumed) editable++
      if (r.png != null) {
        try {
          check(r.png === key(r.file) + '.png', '预览文件名无效')
          const img = await decode(await load('png/' + r.png), d.width, d.height)
          check(d.composite && !d.missingLayers, '缺少原合成图')
          const difference = surface(d.width, d.height)
          row.metrics = compareCanvases(d.composite, img, { tolerance: 2, difference, gain: 4 })
          await visual(row, d.composite, img, difference)
          measured++
          if (row.metrics.changed) changed++
        } catch (e) {
          row.visualError = normalize(e.message)
        }
      } else if (['RGB', 'Grayscale'].includes(expected.mode) && [8, 16].includes(expected.depth))
        row.visualError = normalize(r.previewError?.message || '没有生成 PNG')
      if (!r.steps.save) continue
      const bytes = await load('saved/' + r.file)
      check(bytes.length === r.savedBytes, 'Photoshop 输出文件长度不匹配')
      const saved = openDocument(bytes)
      row.reopened = evidence(saved)
      if (rotationProbe(d.mode)) {
        const rotated = { ...expected, width: d.height, height: d.width }
        row.issues.push(...same(rotated, row.reopened).map(diffDetails), ...compareQuarterTurn(d, saved))
        row.rotatedChannels = scanPSD(d.original).channels
      } else {
        row.issues.push(...same(expected, row.reopened).map(diffDetails), ...compareLayer(d, saved))
        verifyContent(d, saved, row)
      }
      // The embedded profile exposes name and bytes. Two profiles may even
      // carry the same display name with different tone response curves.
      const before = d.profile?.bytes
      const after = saved.profile?.bytes
      if (before?.length !== after?.length || before?.some((v, i) => v !== after[i])) {
        row.issues.push('ICC profile')
        row.icc = { before: before?.length ?? 0, after: after?.length ?? 0 }
      }
      if (outbound && r.steps.persist) await accept(r.file, bytes, row)
    } catch (e) {
      row.error = normalize(e.message)
    } finally {
      if (row.issues.length) structural++
      if (
        row.error ||
        row.returnError ||
        row.rounding16 ||
        row.unchecked.length ||
        !row.resumed ||
        !row.metrics ||
        row.visualError ||
        row.metrics?.changed ||
        row.issues.length
      )
        unresolved++
    }
  }
  const info = {
    schema: 1,
    interrupted,
    phase: report.phase,
    photoshop: normalize(report.photoshop),
    system: normalize(report.system),
    total: rows.length,
    editable,
    structural,
    rounding16: rows.filter((r) => r.rounding16).length,
    measured,
    changed,
    unresolved,
    rows,
  }
  if (outbound) {
    const o = report.origin || {}
    const row = (info.origin = { file: 'origin.psd' })
    try {
      check(
        o.reopened === true && !o.error && !o.closeError,
        normalize(o.error?.message || 'Photoshop 对照稿未重开'),
      )
      const bytes = await load('saved/origin.psd')
      check(bytes.length === o.savedBytes, '原生对照稿长度不符')
      const doc = openDocument(bytes)
      row.expected = evidence(doc)
      row.measurement = scaleProbe(doc, o.measurement)
      check(row.expected.typeTarget === 1, '原生对照稿缺少文字图层')
      await accept('origin.psd', bytes, row)
    } catch (e) {
      row.error = normalize(e.message)
    }
    if (report.stacks) info.stacks = await compareStackControls(report.stacks, load)
    info.prepared = edits.length
  }
  return { info, edits }
}
