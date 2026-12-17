import { photoshopInputs, photoshopPath } from '../core/project-path.js'
import { referenceProfile, profileInputs } from '../core/profile-reference.js'
import { colorSettings, isColorSettings, maxSettingsSize, settingsProfile } from '../core/color-settings.js'
import { extname } from 'node:path'
import { profileList, profileOf, profileDetails, iccFile, maxProfileSize } from '../core/color-profile.js'
import { engineVersion } from '../core/color-engine.js'
import { openDocument } from '../core/document.js'
import { describeProfile } from '../core/color-record.js'
import { proofSettings } from '../core/color-view.js'
import { imageProfile } from '../core/color-export.js'
import { fail, sha256 } from './files.js'

const files = ['.icc', '.icm']
const paths = [...photoshopInputs, '.tif', '.tiff', '.jpg', '.jpeg', '.png', '.webp']
function settings(workspace, file) {
  return colorSettings(workspace.read(file, ['.csf'], maxSettingsSize))
}
async function profileBytes(workspace, file, space) {
  if (isColorSettings(file)) return settingsProfile(settings(workspace, file), space).bytes
  if (!photoshopPath(file)) return workspace.read(file, files, maxProfileSize)
  const profile = await workspace.withSource(file, photoshopInputs, referenceProfile)
  return profile.bytes
}
export async function profileArgs(workspace, o, mode) {
  if (o.space && !isColorSettings(o.profileFile))
    fail('INVALID_ARGUMENT', 'space requires a CSF profileFile.')
  if (o.op === 'convertMode' && !o.profile && !o.profileFile) return o
  if (o.action === 'discard' || o.action === 'resetWorking') {
    if (o.profile || o.profileFile)
      fail('INVALID_ARGUMENT', 'Removing a profile does not take a target profile.')
  } else if (!!o.profile === !!o.profileFile)
    fail('INVALID_ARGUMENT', 'Choose one built-in profile ID or a local profileFile.')
  if (o.op !== 'convertMode' && o.action !== 'convert' && o.flatten)
    fail('INVALID_ARGUMENT', 'Flatten applies only to color conversion.')
  if (o.profileFile) {
    const space =
      o.space ??
      (o.action === 'working'
        ? 'CMYK'
        : (o.mode ?? (mode === 'Duotone' ? 'Grayscale' : mode === 'Indexed' ? 'RGB' : mode)))
    return { ...o, profileData: await profileBytes(workspace, o.profileFile, space) }
  }
  return o
}
export async function listProfiles(workspace, params) {
  const choice = [params.profile, params.file, params.document].filter(Boolean)
  const result = { engine: 'Little CMS ' + engineVersion() }
  if (params.space && !isColorSettings(params.file)) fail('INVALID_ARGUMENT', 'space requires a CSF file.')
  if (!choice.length) {
    if (params.output) fail('INVALID_ARGUMENT', 'Choose a profile to export.')
    return { result: { ...result, profiles: profileList() } }
  }
  if (choice.length !== 1) fail('INVALID_ARGUMENT', 'Choose profile, file or document.')
  let p
  if (params.file && isColorSettings(params.file)) {
    const entries = settings(workspace, params.file)
    if (!params.space) {
      if (params.output) fail('INVALID_ARGUMENT', 'Choose one CSF space to export.')
      result.spaces = Object.entries(entries).map(([space, p]) => ({
        workingSpace: space,
        ...profileDetails(p),
        profileSha256: sha256(p.bytes),
      }))
      return { result }
    }
    p = settingsProfile(entries, params.space)
    result.workingSpace = params.space
  } else if (params.file) p = iccFile(await profileBytes(workspace, params.file))
  else if (params.document) {
    const data = workspace.read(params.document, paths)
    result.inputSha256 = sha256(data)
    if ([...photoshopInputs, '.tif', '.tiff'].includes(extname(params.document).toLowerCase())) {
      const d = openDocument(data)
      result.state = describeProfile(d).state
      p = d.profile
    } else p = imageProfile(data)
  } else p = profileOf(params.profile)
  result.profile = profileDetails(p)
  if (p) result.profileSha256 = sha256(p.bytes)
  if (params.output) {
    if (!p) fail('NO_PROFILE', 'This document has no usable embedded profile.')
    Object.assign(result, workspace.write(params.output, files, p.bytes))
  }
  return { result }
}
export async function proofOptions(workspace, o) {
  if (!o.proof) {
    if (o.gamut || o.paper || o.intent || o.warningColor || o.preserveNumbers || o.black != null)
      fail('INVALID_ARGUMENT', 'Select a proof profile before using proof options.')
    return
  }
  const target = profileInputs.includes(extname(o.proof).toLowerCase())
    ? { profileFile: o.proof }
    : { profile: o.proof }
  return proofSettings(
    await profileArgs(
      workspace,
      {
        ...target,
        intent: o.intent,
        gamut: o.gamut,
        paper: o.paper,
        black: o.black,
        warningColor: o.warningColor,
        preserveNumbers: o.preserveNumbers,
      },
      'CMYK',
    ),
  )
}
