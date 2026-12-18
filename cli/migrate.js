import { GlobalFonts } from '@napi-rs/canvas'
import { fontLookup } from '../core/migration.js'
import { crc32 } from 'node:zlib'
import { createHash } from 'node:crypto'
import { basename, dirname, isAbsolute, relative, sep } from 'node:path'
import { photoshopInputs } from '../core/project-path.js'
import { verifyMigration, memberSource } from '../core/migration-archive.js'
import { migrateProjects } from '../core/project-migration.js'
import { profileArgs } from './profiles.js'
import { iccFile, checkWorkingProfile } from '../core/color-profile.js'
import { fail } from './files.js'

const formats = [...photoshopInputs, '.tif', '.tiff', '.pdf']
const inside = (root, path) => {
  const part = relative(root, path)
  return part !== '..' && !part.startsWith('..' + sep) && !isAbsolute(part)
}

function selection(workspace, inputs, extensions, material = false) {
  if (!inputs?.length) return []
  const paths = inputs.map((p) => workspace.path(p, extensions))
  // Keep directory distinctions, never export absolute machine paths.
  let root = workspace.root || dirname(paths[0])
  for (const path of paths) {
    while (root && !inside(root, path)) {
      const parent = dirname(root)
      root = parent === root ? '' : parent
    }
  }
  return paths.map((path, i) => {
    const name = basename(path)
    const file = { name, relativePath: root ? relative(root, path) : name }
    const value = inputs[i]
    try {
      Object.assign(file, workspace.info(value, extensions))
    } catch (error) {
      if (material || error.code !== 'ENOENT') throw error
    }
    if (material) {
      file.arrayBuffer = () => {
        const result = workspace.readWithInfo(value, extensions)
        if (result.size !== file.size || result.lastModified !== file.lastModified)
          fail('STALE_INPUT', 'Linked asset has changed.')
        return result.data
      }
    } else file.withSource = (task) => workspace.withSource(value, extensions, task)
    return file
  })
}

export async function runMigration(workspace, params, { sources, decode }) {
  if (!!params.output === !!params.dryRun) fail('INVALID_ARGUMENT', 'Choose a new ZIP output path or dryRun.')
  const { inputs, assets, previews, rebuildPreviews, restoreText, protectAdjustments } = params
  let workingProfile
  if (params.workingProfile) {
    const { profileData } = await profileArgs(workspace, {
      op: 'colorProfile',
      action: 'working',
      profileFile: params.workingProfile,
    })
    workingProfile = iccFile(profileData)
    checkWorkingProfile({ mode: 'CMYK' }, workingProfile)
  }
  const fromZip = inputs.length === 1 && /\.zip$/i.test(inputs[0])
  const projects = fromZip ? null : selection(workspace, inputs, formats)
  const materials = selection(workspace, assets, sources, true)
  let preset
  if (params.preset) {
    const bytes = workspace.read(params.preset, ['.json'], 2 * 1024 * 1024)
    try {
      preset = JSON.parse(bytes.toString('utf8').replace(/^\ufeff/, ''))
      if (!preset) throw new Error()
    } catch {
      fail('INVALID_ARGUMENT', 'Expected a mapFonts JSON preset.')
    }
  }
  const local = preset || restoreText ? GlobalFonts.families.map((entry) => entry.family) : []
  const checkFonts = (usage) => fontLookup([...usage.keys()], local, new Map(), !!local.length)
  function digest() {
    const hash = createHash('sha256')
    let crc = 0
    return {
      update(chunk) {
        hash.update(chunk)
        crc = crc32(chunk, crc)
      },
      checksum: () => crc,
      digest: () => hash.digest(),
    }
  }
  const build = (files, write) =>
    migrateProjects(
      files,
      { assets: materials, previews, preset, rebuildPreviews, restoreText, protectAdjustments, workingProfile },
      { write, decode, checkFonts, digest },
    )
  const produce = (write) => {
    if (!fromZip) return build(projects, write)
    return workspace.withSource(inputs[0], ['.zip'], async (source) => {
      const { accepted, ...archive } = await verifyMigration(source, { digest })
      const files = accepted.map((entry) => ({
        name: entry.name,
        relativePath: entry.relativePath,
        withSource: (task) => task(memberSource(source, entry)),
      }))
      for (const path of archive.rejected)
        files.push({
          name: basename(path),
          relativePath: path,
          withSource: () => fail('CHECKSUM_MISMATCH', 'Corrupt member'),
        })
      if (!accepted.length) fail('NO_VERIFIED_PROJECTS', 'No verified documents in migration package.')
      const report = await build(files, write)
      return { ...report, archive: { ...archive, verified: accepted.length } }
    })
  }
  if (params.dryRun) return { result: { ...(await produce()), dryRun: true } }
  return { result: await workspace.writeChunks(params.output, ['.zip'], produce) }
}
