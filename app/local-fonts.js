import { fontLookup, usedFonts } from '../core/migration.js'
import { bindPreviewFont, fontFamily, fontWeight } from '../core/text-style.js'
import { fontCatalog, safeFaceName } from '../core/font-faces.js'
import { characterUsage, checkCoverage } from '../core/font-coverage.js'
import { flatten } from '../core/document.js'

let serial = 0
const faces = new Map()
const pending = new Map()
const safeName = safeFaceName
let inventory,
  generation = 0
const desktop = () => window.photoSuperMac || window.photoSuperWindows
// Keep existing PSD font names unchanged. Only new Chinese titles
// receive a platform default on Windows and in desktop browsers.
export function defaultTextFont() {
  return window.photoSuperWindows || /^Win/.test(navigator.platform) ? 'MicrosoftYaHei' : 'PingFangSC-Regular'
}
export const canReadFaces = () => !!(desktop()?.fontFaces || desktop()?.fonts || window.queryLocalFonts)

// Standalone pages only request browser font permission on an explicit click.
// We retain names and styles in memory for this window only.
export async function installedFaces(refresh = false) {
  if (!refresh && inventory) return inventory
  const host = desktop()
  const current = ++generation
  const task = (async () => {
    let list,
      families = []
    if (host) {
      try {
        list = await host.fontFaces?.(refresh)
      } catch {
        /* Older bridges have only family names. */
      }
      if (!list?.length && host.fonts) families = (await host.fonts()).filter(safeName)
    } else if (refresh && window.queryLocalFonts) {
      list = await window.queryLocalFonts()
    }
    const catalog = fontCatalog(list)
    if (current === generation && refresh) {
      for (const [key, font] of faces) {
        document.fonts.delete(font)
        bindPreviewFont(key, null)
      }
      faces.clear()
      pending.clear()
    }
    for (const f of catalog.values()) families.push(f.family)
    return { catalog, families: [...new Set(families)] }
  })()
  const prior = inventory
  inventory = task
  try {
    return await task
  } catch (e) {
    if (inventory === task) inventory = prior
    throw e
  }
}

// A PostScript name isn't necessarily a valid CSS family. Load only a
// local() source, bind it to a private CSS alias and keep the original
// Photoshop name in the type record. Never accept a CSS URL from a file.
export async function localFace(name, info) {
  const fontSet = globalThis.document?.fonts || globalThis.fonts
  if (!safeName(name) || typeof FontFace !== 'function' || !fontSet) return false
  if (faces.has(name)) return true
  if (pending.has(name)) return pending.get(name)
  const current = generation
  const job = (async () => {
    try {
      const family = 'PhotoSuperFace' + ++serial
      const local = new Set([name])
      if (info?.display) local.add(info.display)
      const font = new FontFace(family, [...local].map((n) => 'local("' + n + '")').join(', '), {
        weight: String(info?.weight || fontWeight(name)),
        style: (info?.italic ?? /italic|oblique/i.test(name)) ? 'italic' : 'normal',
      })
      await font.load()
      if (current !== generation) return false
      fontSet.add(font)
      faces.set(name, font)
      bindPreviewFont(name, family, info)
      return true
    } catch {
      return false
    }
  })()
  pending.set(name, job)
  try {
    return await job
  } finally {
    if (pending.get(name) === job) pending.delete(name)
  }
}

export async function documentFonts(doc, signal) {
  const matches = await matchLocalFonts(usedFonts(doc), signal)
  // Opening a document primes the local CSS aliases. Only compute character
  // coverage on an explicit migration check, where it can be reviewed.
  if (signal) {
    const report = await layerCoverage(flatten(doc.layers), matches, signal)
    for (const [name, row] of report) {
      const info = matches.get(name)
      info.checkedGlyphs = row.checked
      info.missingGlyphs = row.missing
      Object.defineProperty(info, 'glyphsByLayer', { value: row.byLayer })
    }
  }
  return matches
}

export async function layerCoverage(layers, matches, signal) {
  const desktopHost = desktop()
  if (!desktopHost?.fontMissing || signal?.aborted) return new Map()
  const names = new Set()
  for (const [name, row] of matches) if (row.status === 'exact') names.add(name)
  if (!names.size) return new Map()
  return checkCoverage(
    characterUsage(layers, names),
    (name, chars) => desktopHost.fontMissing(name, chars),
    signal,
  )
}

// A fallback is only suggested if the local face covers every missing
// character of the source. Do not guess about script support from a name.
export async function glyphSuggestion(source, absent, catalog, signal) {
  if (!absent || absent.length > 8192 || !desktop()?.fontMissing) return
  const weight = catalog.get(source)?.weight || fontWeight(source)
  const bold = weight >= 600
  const candidates = [
    ...(bold
      ? ['MicrosoftYaHei-Bold', 'PingFangSC-Semibold', 'SourceHanSansSC-Bold']
      : weight <= 300
        ? ['MicrosoftYaHeiLight', 'PingFangSC-Light']
        : []),
    'MicrosoftYaHei',
    'PingFangSC-Regular',
    'SourceHanSansSC-Regular',
    'NotoSansCJKsc-Regular',
    'YuGothic-Regular',
    'MalgunGothic',
    'ArialMT',
    'SegoeUISymbol',
    'SegoeUIEmoji',
    'AppleColorEmoji',
  ]
  for (const name of candidates) {
    if (signal?.aborted) return
    if (name === source || !catalog.has(name)) continue
    try {
      if ((await desktop().fontMissing(name, absent)) === '') return name
    } catch {
      /* Keep previously verified suggestions. */
    }
  }
}

export async function matchLocalFonts(names, signal) {
  if (!names.length) return new Map()
  const exact = new Map()
  const families = new Set()
  let checked = false,
    catalog = new Map()
  try {
    const installed = await installedFaces()
    catalog = installed.catalog
    if (installed.families.length) {
      for (const f of installed.families) families.add(f)
      checked = true
    }
  } catch {
    /* Local face probing also works on the standalone web page. */
  }
  if (!checked)
    checked = (await localFace('Arial')) || (await localFace('Helvetica')) || (await localFace('DejaVu Sans'))
  let index = 0
  async function next() {
    while (index < names.length && !signal?.aborted) {
      const name = names[index++],
        info = catalog.get(name),
        family = info?.family || fontFamily(name)
      if (await localFace(name, info)) exact.set(name, family)
      else if ((name !== family || info) && (await localFace(family, catalog.get(family))))
        families.add(family)
    }
  }
  await Promise.all(Array.from({ length: Math.min(names.length, 6) }, next))
  const matches = fontLookup(names, [...families], exact, checked)
  for (const [name, match] of matches) {
    if (!faces.has(name)) {
      if (catalog.has(name)) Object.assign(match, { status: 'family', family: catalog.get(name).family })
      bindPreviewFont(name, match.status === 'family' ? match.family : null)
    }
  }
  return matches
}
