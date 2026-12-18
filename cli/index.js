#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { operations, validate } from './schema.js'
import { operationSchema } from './operation-guide.js'
import { Workspace, describeError, fail } from './files.js'

const help = `PhotoSuper · local PSD automation
  photosuper inpaint INPUT (--region X,Y,W,H [--smart] | --ops @selection.json)
      [--feather PX] [--context PX] [--provider local|openai|compatible|file] [--image RESULT.png]
      [--prompt TEXT --quality low|medium|high] [--plan SHA256] [--expect SHA256]
      (--dry-run | --packet PATCH.zip | -o NEW.psd|NEW.psb)
    local removes objects offline. AI providers require an approved dry-run plan.
    No key arguments. Use OPENAI_API_KEY or PHOTOSUPER_EDIT_URL, _MODEL and _KEY.
  PSD / PSB inputs include .psdt and .pdd files with Photoshop headers. Save a new .psd or .psb.
  photosuper action --action FILE.json|SET.atn [--index N] [-o COPY.json|COPY.atn]
  photosuper action INPUT --action FILE.json|SET.atn [--index N] [--params JSON --targets JSON --active ID] [--dry-run [--format PSD|PSB|TIFF|PDF] | -o COPY.psd|COPY.psb]
  photosuper migrate [FILE ... | --inputs JSON] [--assets JSON] [--preset FONTS.json] [--previews]
                     [--rebuild-previews flagged|all [--restore-text|--fit-missing-text]]
                     [--protect-adjustments] [--working-profile ICC_OR_PSD_OR_CSF] (--dry-run | -o COPY.zip)
       PSD, PSB, PSDT, PDD, layered TIFF or PDF, or one PhotoSuper migration ZIP. Use explicit linked assets only.
       --previews refreshes thumbnails. --rebuild-previews flagged rebuilds missing or suspect merged previews.
       --restore-text redraws missing type in place. --fit-missing-text also moves clipped text onto the page,
       shrinking oversized runs proportionally. Review fonts and changed pixels before delivery.
  photosuper batch --action FILE.json|SET.atn [--index N] (--jobs JSON | --data ROWS.csv [--template INPUT]) [--format layered|psd|psb|png|jpg|webp --max-size N] (--dry-run | -o RESULTS.zip)
       [--expect-action SHA256] [--allow-files] [--acknowledge]
  photosuper inspect INPUT [--page 1] [--migration] [--roundtrip]
  photosuper package INPUT -o NEW.zip [--links '[{"id":8,"path":"Banner.psb"}]']
  photosuper shortcuts [PRESET.kys|PRESET.json] [--query TEXT] [--offset N] [--limit N] [--settings JSON] [--dry-run | -o OUT.kys|OUT.json|OUT.html]
  photosuper variables [INPUT] [--settings JSON] [--ops JSON] [--dry-run | -o OUT.zip|OUT.psd|OUT.psb|OUT.csv|OUT.tsv]
       No arguments prints settings. Explicit assets only. The batch default keeps just the active row in each file.
  photosuper measure INPUT [--kind overview|ruler|selection|count|sampler|notes|log]
       [--ops JSON] [--points JSON] [--scale JSON] [--diameter 1] [--threshold 128]
       [--min-pixels 1] [--max-pixels N] [--connectivity 4|8] [--histogram] [-o CSV|TSV|JSON]
  photosuper metadata [INPUT [--gps] [--details] [--template TEMPLATE.xmp] [--ops JSON]
      [--dry-run | -o COPY.psd | -o META.xmp [--format template|rights|packet]]]
  photosuper raw [--field masks]
  photosuper hdr [INPUT [--info | --settings JSON --ops JSON (--dry-run | -o OUT.exr|OUT.hdr|OUT.pfm|OUT.psd|OUT.psb|OUT.tif|OUT.png)]]
       No arguments prints import, preview, export and selective update options.
  photosuper combine [FILE FILE ... | --inputs JSON] [--settings JSON] [--ops JSON] (-o OUT.psd|OUT.psb|OUT.tif|OUT.pdf | --dry-run)
       settings.method = layers | panorama | focus | exposure | statistics | hdr. No arguments prints schema and examples.
  photosuper raw INPUT [--id LAYER] [--info] [--settings JSON] [--xmp FILE.xmp | --embedded-xmp]
       [--dcp FILE.dcp] [--max-size N] [--scope all|instance] [--replace-edited] [--ops JSON]
       [--extract source|dcp] [--dry-run | -o FILE.psd|.psb|.tif|.png|.jpg|.webp|.xmp]
  photosuper eps INPUT [--page 1] [--ops JSON] [--settings JSON] [--dry-run [--proof total|composite|INDEX] [--ink-limit 300] | -o PRINT.eps|PRINT.zip]
  photosuper pdf INPUT [--page 1] [--limit 20] [--text]
  photosuper pdf (INPUT [--page 1] [--pdf JSON] [--ops JSON] | --inputs JSON) [--settings JSON] (-o BOOK.pdf | --dry-run)
  photosuper tiff INPUT.tif
  photosuper tiff --inputs JSON [--tiff JSON] (-o BOOK.tif | --dry-run)
  photosuper duotone (--library SET.ado | --document DUOTONE.psd) [-o FILE.ado]
  photosuper table (--library SET.act | --document INDEXED.psd) [-o FILE.act]
  photosuper profiles [--profile ID | --file ICC_OR_PSD_OR_CSF [--space RGB|CMYK|Grayscale|Spot] | --document INPUT] [-o FILE.icc]
  photosuper objects INPUT [--id LAYER] [--threshold 0.45]
  photosuper faces INPUT [--id LAYER] [--engine auto|offline|vision|portable]
  photosuper extract INPUT --id LAYER [--mesh FILTER_INDEX | --adjustment-source] -o NEW_FILE
       --adjustment-source extracts the editable PSD/PSB inside a protected adjustment object.
  photosuper render INPUT -o IMAGE [--png-depth 8|16] [--jpeg JSON] [--metadata none|rights|all] [--max-size PIXELS] [--recompose] [--comp NAME | --comp-id ID | --sheet | --artboard ID | --boards | --slice ID | --slices | --frame INDEX | --time SECONDS | --storyboard]
       [--color-space srgb|document|untagged] [--working-profile CMYK.icc|PRINT.psd|SETTINGS.csf] [--proof PROFILE.icc|SETTINGS.csf|ID --gamut --warning-color '#808080' --paper --no-black --preserve-numbers --intent relative|absolute|perceptual|saturation]
  photosuper animate INPUT -o NEW.gif|NEW.png|NEW.mp4|NEW.webm [--start INDEX --end INDEX | --from SECONDS --to SECONDS --fps FPS] [--audio SOUND.wav] [--colors N] [--max-size PIXELS] [--repeats N]
  photosuper export INPUT --group comps|frames|artboards|slices [--html] [--include-auto] [--slice-ids 2,5] [--format png|jpg|webp|psd|psb] [--max-size PIXELS] -o NEW.zip
  photosuper selection INPUT --ops JSON [--view overlay|mask|cutout|black|white] [-o VIEW.png]
  photosuper compare INPUT [--against OTHER | --redraw-shapes] [-o DIFF.png] [--tolerance 2] [--gain 4]
  photosuper large INPUT [--checksum] [--offset N --limit N] [--layer INDEX [--mask user|real | --rename NAME]]
       [--convert | --thumbnail | --channel INDEX] [--region X,Y,W,H] [--max-size PX | --ops JSON] [--write-back [--wrap] [--kind smart|pixel] [--name NAME]]
  photosuper large INPUT --regions JSON -o NEW.psd|NEW.psb  (ordered array of {region:[x,y,w,h],ops,...}, one copy)
       [--expect SHA256] [--dry-run | -o COPY.psd|COPY.psb|REGION.png]
  photosuper apply INPUT [--page 1] [--pdf JSON] --ops JSON (-o COPY.psd|COPY.psb|COPY.tif|COPY.pdf | --dry-run [--format PSD|PSB|TIFF|PDF]) [--tiff JSON] [--pdf-export JSON] [--photoshop-16] [--photoshop-inks] [--appearance | --protect-adjustments]
  photosuper new --width W --height H [--background '#RRGGBB'] [--ops JSON] (-o OUT.psd | --dry-run)
       [--mode RGB|CMYK|Grayscale|Lab] [--depth 8|16|32] [--resolution PPI] [--format PSD|PSB|TIFF|PDF] [--tiff JSON] [--pdf-export JSON] [--photoshop-16] [--photoshop-inks] [--appearance | --protect-adjustments]
       --photoshop-inks aligns outer CMYK gradient-map inks to 0.01% in a separate layered PSD/PSB.
       --appearance writes a separate merged PSD/PSB at the same depth. Keep the layered source for editing.
       --protect-adjustments embeds at-risk adjustments and their inputs in a smart object. Edit its contents in PhotoSuper.
  photosuper lut [INPUT [--id LAYER [--original | --profile]] [--ops JSON] | --library FILE] [--settings JSON] [--dry-run | -o FILE.cube|FILE.3dl|FILE.csp|FILE.look|FILE.icc|FILE.spi3d|FILE.png]
       With no arguments show lookup settings. Use settings.ids to bake selected adjustment layers.
  photosuper tone INPUT [--colors] [--points '[[x,y],[x,y,radius]]'] [--id LAYER] [--source below] [-o SWATCH.png|DATA.json]
  photosuper tone INPUT [--page 1] [--id LAYER] [--source image|through|below|layer] [--channel red] [--plate 0] [--low 0 --high 255] [--weighted] [--bins] [--ops JSON] [-o PLOT.png|BINS.csv|DATA.json|TONE.acv|MAP.amp|SET.alv|HUE.ahu|INKS.asv]
  photosuper tone --library TONE.acv|MAP.amp|SET.alv|HUE.ahu|INKS.asv
  photosuper styles (--library SET.asl | --document FILE.psd [--effects-only]) [--index 0] [-o SET.asl|STYLE.png]
  photosuper patterns (--library SET.pat | --document FILE.psd) [--index 0] [-o SET.pat|PATTERN.png] [--gimp]
  photosuper gradients [--library SET.grd|RAMP.ggr|SET.json | --document FILE [--sample 8]] [--index 0] [-o RAMP.png|RAMP.ggr|SET.grd|SET.json]
  photosuper brushes [--library TIPS.abr|SET.json] [--index 0] [-o TIP.png|SET.json|TIPS.abr]
  photosuper filters [--kind 'gaussian blur']
  photosuper operations [--query WORDS | --op NAME [--kind TYPE [--mode RGB|CMYK|Lab|Grayscale]] [--field KEY | --full]]
  photosuper schema [--op NAME]
  photosuper mcp --root PROJECT_DIRECTORY

JSON may be supplied inline, via @file.json or - for stdin. Use --expect SHA256 on input commands
to reject a stale file. PDF and TIFF pages start at 1. PDF input accepts --pdf '{"mode":"smart","box":"trim","resolution":300}'.
Use apply for editable PDF output or pdf for a flat page or book. Never overwrites.

Hide a layer and save a copy
  photosuper apply original.psb --ops '[]' -o copy.psd
  photosuper apply poster.psd --ops '[{"op":"set","id":1,"visible":false}]' -o alt.psd
`

const string = { type: 'string' }
const out = { output: { type: 'string', short: 'o' } }
const edits = { ...out, ops: string, tiff: string, 'pdf-export': string, 'dry-run': { type: 'boolean' } }
const input = { expect: string, page: string, pdf: string }
const actionFlags = {
  action: string,
  index: string,
  'expect-action': string,
  'allow-files': { type: 'boolean' },
  acknowledge: { type: 'boolean' },
  'dry-run': { type: 'boolean' },
  ...out,
}
const options = {
  inpaint: { ...out, expect:string, ops:string, region:string, smart:{type:'boolean'}, feather:string, context:string,
    provider:string, image:string, prompt:string, quality:string, plan:string, packet:string,
    'dry-run':{type:'boolean'} },
  shortcuts: {
    query: string,
    offset: string,
    limit: string,
    settings: string,
    ...out,
    'dry-run': { type: 'boolean' },
  },
  variables: { expect: string, settings: string, ops: string, ...out, 'dry-run': { type: 'boolean' } },
  large: {
    ...out,
    expect: string,
    layer: string,
    channel: string,
    mask: string,
    region: string,
    regions: string,
    rename: string,
    convert: { type: 'boolean' },
    thumbnail: { type: 'boolean' },
    limit: string,
    offset: string,
    ops: string,
    'max-size': string,
    'write-back': { type: 'boolean' },
    wrap: { type: 'boolean' },
    kind: string,
    name: string,
    checksum: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
  },
  measure: {
    ...input,
    ...out,
    kind: string,
    ops: string,
    points: string,
    scale: string,
    diameter: string,
    threshold: string,
    'min-pixels': string,
    'max-pixels': string,
    connectivity: string,
    histogram: { type: 'boolean' },
  },
  metadata: {
    ...input,
    ...out,
    ops: string,
    template: string,
    format: string,
    'dry-run': { type: 'boolean' },
    gps: { type: 'boolean' },
    details: { type: 'boolean' },
  },
  raw: {
    ...edits,
    ...input,
    settings: string,
    xmp: string,
    dcp: string,
    id: string,
    field: string,
    extract: string,
    scope: string,
    'max-size': string,
    info: { type: 'boolean' },
    'embedded-xmp': { type: 'boolean' },
    'replace-edited': { type: 'boolean' },
  },
  eps: {
    ...input,
    ...out,
    ops: string,
    settings: string,
    proof: string,
    'ink-limit': string,
    'dry-run': { type: 'boolean' },
  },
  pdf: {
    ...input,
    ...out,
    ops: string,
    inputs: string,
    settings: string,
    text: { type: 'boolean' },
    limit: string,
    'dry-run': { type: 'boolean' },
  },
  tiff: { inputs: string, tiff: string, 'dry-run': { type: 'boolean' }, ...out },
  action: {
    ...actionFlags,
    format: string,
    ...input,
    tiff: string,
    'pdf-export': string,
    params: string,
    targets: string,
    active: string,
  },
  batch: { ...actionFlags, jobs: string, data: string, template: string, format: string, 'max-size': string },
  inspect: { ...input, migration: { type: 'boolean' }, roundtrip: { type: 'boolean' } },
  package: { ...input, ...out, links: string },
  animate: {
    ...input,
    ...out,
    'max-size': string,
    from: string,
    to: string,
    fps: string,
    audio: string,
    start: string,
    end: string,
    colors: string,
    repeats: string,
  },
  export: {
    ...input,
    ...out,
    group: string,
    format: string,
    'max-size': string,
    html: { type: 'boolean' },
    'include-auto': { type: 'boolean' },
    'slice-ids': string,
  },
  objects: { ...input, id: string, threshold: string },
  faces: { ...input, id: string, engine: string },
  extract: { ...input, ...out, id: string, mesh: string, 'adjustment-source': { type: 'boolean' } },
  selection: { ...input, ...out, ops: string, 'max-size': string, view: string },
  duotone: { library: string, document: string, ...out },
  table: { library: string, document: string, ...out },
  profiles: { profile: string, file: string, space: string, document: string, ...out },
  render: {
    ...input,
    'png-depth': string,
    jpeg: string,
    metadata: string,
    'color-space': string,
    'working-profile': string,
    proof: string,
    intent: string,
    'warning-color': string,
    gamut: { type: 'boolean' },
    paper: { type: 'boolean' },
    'no-black': { type: 'boolean' },
    'preserve-numbers': { type: 'boolean' },
    time: string,
    frame: string,
    artboard: string,
    slice: string,
    slices: { type: 'boolean' },
    boards: { type: 'boolean' },
    storyboard: { type: 'boolean' },
    ...out,
    'max-size': string,
    comp: string,
    'comp-id': string,
    sheet: { type: 'boolean' },
    recompose: { type: 'boolean' },
  },
  compare: { ...input, ...out, against: string, tolerance: string, gain: string, 'redraw-shapes': { type: 'boolean' } },
  hdr: {
    ...out,
    expect: string,
    info: { type: 'boolean' },
    settings: string,
    ops: string,
    'dry-run': { type: 'boolean' },
  },
  migrate: {
    inputs: string, assets: string, preset: string, previews: { type: 'boolean' },
    'rebuild-previews': string, 'restore-text': { type: 'boolean' }, 'fit-missing-text': { type: 'boolean' },
    'protect-adjustments': { type: 'boolean' }, 'working-profile': string,
    ...out, 'dry-run': { type: 'boolean' },
  },
  combine: { inputs: string, settings: string, ...edits, format: string },
  apply: { ...input, ...edits, format: string, 'photoshop-inks': { type: 'boolean' }, 'photoshop-16': { type: 'boolean' }, appearance: { type: 'boolean' }, 'protect-adjustments': { type: 'boolean' } },
  new: {
    ...edits,
    'photoshop-inks': { type: 'boolean' },
    'photoshop-16': { type: 'boolean' },
    'protect-adjustments': { type: 'boolean' },
    appearance: { type: 'boolean' },
    width: string,
    height: string,
    background: string,
    mode: string,
    depth: string,
    resolution: string,
    format: string,
  },
  filters: { kind: string },
  lut: {
    id: string,
    library: string,
    page: string,
    expect: string,
    settings: string,
    original: { type: 'boolean' },
    profile: { type: 'boolean' },
    ops: string,
    'dry-run': { type: 'boolean' },
    ...out,
  },
  tone: {
    colors: { type: 'boolean' },
    points: string,
    id: string,
    library: string,
    source: string,
    channel: string,
    plate: string,
    page: string,
    low: string,
    high: string,
    bins: { type: 'boolean' },
    weighted: { type: 'boolean' },
    ops: string,
    ...out,
  },
  styles: { library: string, document: string, index: string, 'effects-only': { type: 'boolean' }, ...out },
  patterns: { library: string, document: string, index: string, gimp: { type: 'boolean' }, ...out },
  gradients: { library: string, document: string, sample: string, index: string, ...out },
  brushes: { library: string, index: string, ...out },
  operations: {
    query: string,
    op: string,
    kind: string,
    mode: string,
    field: string,
    full: { type: 'boolean' },
  },
  schema: { op: string },
  mcp: { root: string },
}

function parseOps(value) {
  if (value === undefined) return undefined
  let json = value
  if (value === '-') json = readFileSync(0, 'utf8')
  if (value.startsWith('@')) json = readFileSync(value.slice(1), 'utf8')
  if (json.length > 2_000_000) fail('TOO_LARGE', 'Operations JSON exceeds 2M characters.')
  try {
    return JSON.parse(json)
  } catch (error) {
    fail('INVALID_JSON', 'Expected valid JSON. ' + error.message)
  }
}

async function main([command, ...args]) {
  if (!command || ['help', '-h', '--help'].includes(command) || args.includes('--help')) {
    return console.log(help)
  }
  if (!Object.hasOwn(options, command)) fail('USAGE', 'Unknown command. See photosuper --help.')
  const { values, positionals } = parseArgs({ args, options: options[command], allowPositionals: true })
  const needsInput = [
    'inpaint',
    'large',
    'measure',
    'inspect',
    'package',
    'objects',
    'faces',
    'extract',
    'render',
    'compare',
    'apply',
    'selection',
    'export',
    'animate',
  ].includes(command)
  if (command === 'shortcuts' && values.offset != null) values.offset = Number(values.offset)
  if (['shortcuts', 'variables', 'hdr'].includes(command) && positionals.length === 1)
    values.input = positionals.pop()
  if (command === 'action' || command === 'batch') {
    if (command === 'action' && positionals.length === 1) values.input = positionals.pop()
    for (const key of ['params', 'targets', 'jobs'])
      if (values[key] != null) values[key] = parseOps(values[key])
    if (values.active != null) values.active = Number(values.active)
    if ('max-size' in values) {
      values.maxSize = Number(values['max-size'])
      delete values['max-size']
    }
    if ('allow-files' in values) {
      values.allowFiles = values['allow-files']
      delete values['allow-files']
    }
    if ('expect-action' in values) {
      values.expectAction = values['expect-action']
      delete values['expect-action']
    }
    if (values.action === '-' || values.action?.startsWith('{')) values.action = parseOps(values.action)
  }
  if (command === 'large') {
    for (const k of ['offset', 'layer', 'channel']) if (k in values) values[k] = Number(values[k])
    if ('regions' in values) values.regions = parseOps(values.regions)
    if ('region' in values) {
      if (!/^\d+,\d+,\d+,\d+$/.test(values.region)) fail('INVALID_ARGUMENT', 'Use --region X,Y,W,H.')
      values.region = values.region.split(',').map(Number)
    }
    if ('max-size' in values) {
      values.maxSize = Number(values['max-size'])
      delete values['max-size']
    }
    if ('write-back' in values) {
      values.writeBack = true
      delete values['write-back']
    }
  }
  if (command === 'inpaint') {
    if (values.region != null) {
      if (!/^\d+,\d+,\d+,\d+$/.test(values.region)) fail('INVALID_ARGUMENT', 'Use --region X,Y,W,H.')
      values.region = values.region.split(',').map(Number)
    }
    if (values.feather != null) values.feather = Number(values.feather)
    if (values.context != null) values.context = Number(values.context)
  }
  if (command === 'gradients' && values.sample != null) values.sample = Number(values.sample)
  if (command === 'tone' && values.points !== undefined) values.points = parseOps(values.points)
  if (command === 'measure') {
    for (const key of ['scale', 'points']) if (values[key] !== undefined) values[key] = parseOps(values[key])
    for (const key of ['diameter', 'threshold', 'connectivity', 'min-pixels', 'max-pixels'])
      if (values[key] !== undefined) {
        const value = Number(values[key])
        delete values[key]
        values[key.replace('-p', 'P')] = value
      }
  }
  if (command === 'raw') {
    if (values.id != null) values.id = Number(values.id)
    if ('embedded-xmp' in values) {
      values.embeddedXmp = true
      delete values['embedded-xmp']
    }
    if ('replace-edited' in values) {
      values.replaceEdited = true
      delete values['replace-edited']
    }
  }
  if (command === 'tone' || command === 'lut')
    for (const key of ['id', 'low', 'high', 'plate'])
      if (values[key] != null) values[key] = Number(values[key])
  if (['tone', 'lut', 'raw', 'eps', 'tiff', 'metadata', 'pdf'].includes(command) && positionals.length === 1)
    values.input = positionals.pop()
  if (values.page != null) values.page = Number(values.page)
  if (command === 'eps') {
    if (/^\d+$/.test(values.proof)) values.proof = Number(values.proof)
    if ('ink-limit' in values) {
      values.inkLimit = Number(values['ink-limit'])
      delete values['ink-limit']
    }
  }
  if (values.limit != null) values.limit = Number(values.limit)
  if ('pdf-export' in values) {
    values.pdfExport = parseOps(values['pdf-export'])
    delete values['pdf-export']
  }
  for (const k of ['tiff', 'inputs', 'assets', 'settings', 'pdf', 'jpeg'])
    if (values[k] != null) values[k] = parseOps(values[k])
  if ((command === 'combine' || command === 'migrate') && positionals.length) {
    if (values.inputs) fail('USAGE', 'Pass positional files or --inputs JSON.')
    values.inputs = command === 'migrate' ? positionals.splice(0) : positionals.splice(0).map((input) => ({ input }))
  }
  if (positionals.length !== Number(needsInput))
    fail('USAGE', 'Check input arguments. See photosuper --help.')
  if (command === 'schema')
    return console.log(
      JSON.stringify(z.toJSONSchema(values.op ? operationSchema(values.op) : operations), null, 2),
    )
  if (command === 'mcp') {
    if (!values.root) fail('INVALID_ROOT', 'Use photosuper mcp --root PROJECT_DIRECTORY.')
    const workspace = new Workspace(values.root)
    const { serve } = await import('./mcp.js')
    await serve(workspace)
    return
  }
  if (needsInput) values.input = positionals[0]
  if (command === 'package' && values.links !== undefined) values.links = parseOps(values.links)
  if (command === 'styles' && 'effects-only' in values) {
    values.effectsOnly = values['effects-only']
    delete values['effects-only']
  }
  if (
    ['brushes', 'gradients', 'styles', 'patterns', 'batch', 'action'].includes(command) &&
    values.index != null
  )
    values.index = Number(values.index)
  if (command === 'render') {
    if ('png-depth' in values) {
      values.pngDepth = Number(values['png-depth'])
      delete values['png-depth']
    }
    for (const [a, b] of [
      ['color-space', 'colorSpace'],
      ['warning-color', 'warningColor'],
      ['preserve-numbers', 'preserveNumbers'],
    ])
      if (a in values) {
        values[b] = values[a]
        delete values[a]
      }
    if ('no-black' in values) {
      values.black = false
      delete values['no-black']
    }
  }
  if (['faces','objects'].includes(command) && values.id != null) values.id = Number(values.id)
  if (command === 'objects' && values.threshold != null) values.threshold = Number(values.threshold)
  if (command === 'extract') {
    values.id = Number(values.id)
    if (values.mesh != null) values.mesh = Number(values.mesh)
    if (values['adjustment-source'] !== undefined) {
      values.adjustmentSource = values['adjustment-source']
      delete values['adjustment-source']
    }
  }
  if (command === 'compare') {
    if ('redraw-shapes' in values) {
      values.redrawShapes = values['redraw-shapes']
      delete values['redraw-shapes']
    }
    if (values.gain !== undefined) values.gain = Number(values.gain)
    if (values.tolerance !== undefined) values.tolerance = Number(values.tolerance)
  }
  if (['raw', 'render', 'selection', 'export', 'animate'].includes(command)) {
    if ('include-auto' in values) {
      values.includeAuto = values['include-auto']
      delete values['include-auto']
    }
    if ('slice-ids' in values) {
      const args = values['slice-ids']
      if (!/^\d+(,\d+)*$/.test(args)) fail('INVALID_ARGUMENT', 'Use --slice-ids 2,5')
      values.sliceIds = args.split(',').map(Number)
      delete values['slice-ids']
    }
    for (const key of [
      'slice',
      'frame',
      'artboard',
      'start',
      'end',
      'colors',
      'repeats',
      'time',
      'from',
      'to',
      'fps',
    ])
      if (key in values) values[key] = Number(values[key])
    if (command === 'render' && !values.output) fail('USAGE', 'Use -o FILE.png to render an image.')
    if ('comp-id' in values) {
      values.compId = Number(values['comp-id'])
      delete values['comp-id']
    }
    if ('max-size' in values) {
      values.maxSize = Number(values['max-size'])
      delete values['max-size']
    }
  }
  if (command === 'new') {
    values.width = Number(values.width)
    values.height = Number(values.height)
    if (values.depth != null) values.depth = Number(values.depth)
    if (values.resolution != null) values.resolution = Number(values.resolution)
    if (values.background === 'transparent') delete values.background
  }
  if ('ops' in values) values.ops = parseOps(values.ops)
  if ('dry-run' in values) {
    values.dryRun = values['dry-run']
    delete values['dry-run']
  }
  if (values['working-profile'] !== undefined) {
    values.workingProfile = values['working-profile']
    delete values['working-profile']
  }
  if (values['rebuild-previews'] !== undefined) {
    values.rebuildPreviews = values['rebuild-previews']
    delete values['rebuild-previews']
  }
  if (values['restore-text'] !== undefined || values['fit-missing-text'] !== undefined) {
    if (values['restore-text'] && values['fit-missing-text'])
      fail('USAGE', 'Choose --restore-text or --fit-missing-text.')
    values.restoreText = values['fit-missing-text'] ? 'fit' : values['restore-text']
    delete values['restore-text']
    delete values['fit-missing-text']
  }
  if (values['protect-adjustments'] !== undefined) {
    values.protectAdjustments = values['protect-adjustments']
    delete values['protect-adjustments']
  }
  if (values['photoshop-inks'] !== undefined) {
    values.photoshopInks = values['photoshop-inks']
    delete values['photoshop-inks']
  }
  if (values['photoshop-16'] !== undefined) {
    values.photoshop16 = values['photoshop-16']
    delete values['photoshop-16']
  }
  const params = validate(command, values)
  const { execute } = await import('./engine.js')
  const { result } = await execute(command, params, new Workspace())
  console.log(JSON.stringify(result))
}

main(process.argv.slice(2)).catch((error) => {
  console.error(JSON.stringify({ error: describeError(error) }))
  process.exitCode = 1
})
