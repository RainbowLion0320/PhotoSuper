import { photoshopInputs } from '../core/project-path.js'
import { openDocument } from '../core/document.js'
import { readADO, describeDuotone, inkSteps } from '../core/duotone.js'
import { fail, sha256 } from './files.js'

export function loadInks(workspace, op) {
  const inkData = workspace.read(op.inkFile, ['.ado'], 524)
  readADO(inkData)
  return { ...op, inkData }
}
export function listInks(workspace, params) {
  if (!!params.library === !!params.document)
    fail('INVALID_ARGUMENT', 'Choose an ADO file or duotone PSD/PSB.')
  const data = params.library
    ? workspace.read(params.library, ['.ado'], 524)
    : workspace.read(params.document, [...photoshopInputs])
  const duo = params.library ? readADO(data) : openDocument(data).duotone
  if (!duo) fail('INVALID_ARGUMENT', 'No readable duotone ink definition.')
  const result = { inputSha256: sha256(data), inputLevels: inkSteps, ...describeDuotone(duo) }
  if (params.output) Object.assign(result, workspace.write(params.output, ['.ado'], duo.raw))
  return { result }
}
