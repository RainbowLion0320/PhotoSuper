import { readFileSync } from 'node:fs'
import { basename } from 'node:path'

function summary(rows) {
  if (!rows.length) return { files: 0 }
  const selected = rows.map((x) => x.metrics)
  return {
    files: rows.length,
    exact: selected.filter((m) => m.changed === 0).length,
    maxAtMost2: selected.filter((m) => m.max <= 2).length,
    maeAtMost1: selected.filter((m) => m.mae <= 1).length,
    maeAtLeast10: selected.filter((m) => m.mae >= 10).length,
    meanFileMae: selected.reduce((sum, m) => sum + m.mae, 0) / rows.length,
  }
}
const reports = process.argv.slice(2)
if (!reports.length) throw Error('node scripts/summary.js output/results.jsonl [other.jsonl]')
for (const path of reports) {
  const rows = readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
  const measured = rows.filter((r) => r.metrics)
  const controls = measured.filter(
    (r) => r.writer === 'Adobe Photoshop' && basename(r.file) !== 'expected.psd',
  )
  const rgb = controls.filter((r) => r.depth === 8 && r.mode === 'RGB')
  const failures = Object.create(null)
  for (const r of rows.filter((row) => !row.metrics)) {
    const reason = r.error || r.skipped || 'unmeasured'
    failures[reason] = (failures[reason] || 0) + 1
  }
  console.log(
    JSON.stringify(
      {
        report: path,
        files: rows.length,
        unmeasured: failures,
        measured: summary(measured),
        ...(measured.some(r => r.shapes) ? {
          shapeRedraw: summary(measured.filter(r => r.shapes?.layers)),
          shapeLayers: measured.reduce((n, r) => n + (r.shapes?.layers || 0), 0),
          cachedShapeLayers: measured.reduce((n, r) => n + (r.shapes?.cached || 0), 0),
        } : {}),
        photoshop: summary(controls),
        photoshopRGB8: summary(rgb),
        ...(controls.some(r => r.historyTool || r.creatorTool) ? {
          photoshopByHistory: summary(controls.filter(r => r.historyTool === 'Adobe Photoshop')),
          otherRecordedTool: summary(controls.filter(r => r.historyTool && r.historyTool !== 'Adobe Photoshop')),
          photoshopCreatorOnly: summary(controls.filter(r => !r.historyTool && r.creatorTool === 'Adobe Photoshop')),
          unconfirmedOrigin: summary(controls.filter(r => !r.historyTool && r.creatorTool !== 'Adobe Photoshop')),
        } : {}),
      },
      null,
      2,
    ),
  )
}
