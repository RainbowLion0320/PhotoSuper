import { photoshopInputs } from '../core/project-path.js'
import { openDocument } from '../core/document.js'
import { readAct, writeAct, currentTable, tableInfo } from '../core/color-table.js'
import { fail, sha256 } from './files.js'

export function loadTable(workspace, op) {
  if (!op.paletteFile) return op
  if (op.palette || op.transparent != null) fail('INVALID_ARGUMENT', 'Choose one ACT file or a JSON palette.')
  const { colors, transparent } = tableInfo(readAct(workspace.read(op.paletteFile, ['.act'], 772)))
  return { ...op, palette: colors, transparent }
}
export function listTable(workspace, params) {
  if (!!params.library === !!params.document)
    fail('INVALID_ARGUMENT', 'Choose an ACT file or indexed PSD/PSB.')
  const data = params.library
    ? workspace.read(params.library, ['.act'], 772)
    : workspace.read(params.document, [...photoshopInputs, '.tif', '.tiff'])
  const table = params.library ? readAct(data) : currentTable(openDocument(data))
  const result = { inputSha256: sha256(data), ...tableInfo(table) }
  if (params.output) Object.assign(result, workspace.write(params.output, ['.act'], writeAct(table)))
  return { result }
}
