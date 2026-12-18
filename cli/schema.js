import { shortcutsSchema } from './shortcut-schema.js'
import { variableSchemas, variableSchema } from './variable-schema.js'
import { fitModes } from '../core/type-fit.js'
import { lutCommandSchema } from './lut-schema.js'
import { hdrCommand } from './hdr-schema.js'
import { combineCommand } from './combine-schema.js'
import { pdfCommand, pdfPage, pdfImport, pdfOutput } from './pdf-schema.js'
import { analysisFields, measureFields } from '../core/analysis-fields.js'
import { rasterInfoModes } from '../core/info-raster.js'
import { metadataStep, metadataFields } from '../core/info-fields.js'
import { actionSource, actionValues } from '../core/action-format.js'
import { paletteMethods } from '../core/indexed-color.js'
import { screenShapes } from '../core/mode-screen.js'
import { colorIntents } from '../core/color-engine.js'
import { timelineActions, onionModes } from '../core/timeline.js'
import { keyTracks, interpolationNames } from '../core/timeline-keys.js'
import { frameActions, disposalModes, flagNames } from '../core/frames.js'
import { exportGroups, outputTypes } from '../core/bulk-export.js'
import { compActions } from '../core/layer-comps.js'
import { areaSchemas, pixelColor } from './area-schema.js'
import { layerSchemas } from './layer-schema.js'
import { geometrySchemas } from './geometry-schema.js'
import { selectionOperations } from './selection-schema.js'
import { selectionViews } from '../core/selection-preview.js'
import { filterOperations, filterKind } from './filter-schema.js'
import { smartOperations } from './smart-schema.js'
import { gradient, liveGradient, shapeFields, maskFields, pathFields } from './vector-schema.js'
import { alignments, aliases, characterRanges, kernModes, paragraphRanges, warpStyles } from '../core/text-style.js'
import { adjustmentKinds } from '../core/adjustment-edit.js'
import { styleActions } from '../core/style-group.js'
import { bevelStyles, bevelTechniques, glowTechniques } from '../core/style-edit.js'
import { gradientMethods } from '../core/shape-edit.js'
import { effectKeys } from '../core/styles.js'
import { blendModes } from '../core/blend.js'
import { contentScaleSchema } from './scale-schema.js'
import { retouchSchema, repairSchema } from './retouch-schema.js'
import { brushReference, brushPoints } from './brush-schema.js'
import { z } from 'zod'
import { labelNames } from '../core/layer-options.js'
import { fail } from '../core/failure.js'

const dimension = z.int().min(1).max(16384)
const coordinate = z.int().min(-30000).max(30000)
const box = { x: coordinate, y: coordinate, width: dimension, height: dimension }
const selection = z.strictObject(box).optional()
const curvePoints = z
  .array(z.array(z.int().min(0).max(255)).length(2))
  .min(2)
  .max(19)
const position = { x: coordinate.optional(), y: coordinate.optional() }
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)
const name = z.string().trim().min(1).max(255).optional()
const id = z.union([z.int().nonnegative(), z.string().regex(/^\$(base|[1-9]\d*)$/)])
const compRef = { compId: z.int().optional(), ref: name, index: z.int().nonnegative().optional() }
const text = z.string().min(1).max(65535)
const character = {
  kernMode: z.enum(kernModes).optional(),
  font: z.string().trim().min(1).max(127).optional(),
  color: color.optional(),
  strokeColor: color.optional(),
  ...Object.fromEntries(
    ['bold', 'italic', 'strike', 'underline', 'ligatures', 'noBreak', 'fill'].map((k) => [
      k,
      z.boolean().optional(),
    ]),
  ),
  ...Object.fromEntries(
    Object.entries(characterRanges).map(([k, [, a, b, int]]) => [
      k,
      (int ? z.int() : z.number()).min(a).max(b).optional(),
    ]),
  ),
}
const paragraph = {
  ...Object.fromEntries(
    Object.entries(paragraphRanges).map(([k, [a, b]]) => [k, z.number().min(a).max(b).optional()]),
  ),
  align: z.enum(alignments).optional(),
  hyphenate: z.boolean().optional(),
  everyLine: z.boolean().optional(),
  hanging: z.boolean().optional(),
}
const style = {
  ...character,
  ...paragraph,
  shape: z.enum(['point', 'box']).optional(),
  boxWidth: z.number().min(1).max(16384).optional(),
  boxHeight: z.number().min(1).max(16384).optional(),
  fitBox: z.enum(fitModes).optional(),
  orientation: z.enum(['horizontal', 'vertical']).optional(),
  antiAlias: z.enum(aliases).optional(),
  matrix: z.array(z.number().min(-100000).max(100000)).length(6).optional(),
  warp: z.enum(warpStyles).optional(),
  bend: z.number().min(-100).max(100).optional(),
  perspective: z.number().min(-100).max(100).optional(),
  perspectiveOther: z.number().min(-100).max(100).optional(),
  spans: z
    .array(
      z.strictObject({
        ...character,
        ...paragraph,
        start: z.int().min(0).max(65534),
        end: z.int().min(1).max(65535),
      }),
    )
    .max(512)
    .optional()
    .describe(
      'Character styling and whole paragraphs touched by a range in UTF-16 offsets, end exclusive, after the text change.',
    ),
  path: z
    .strictObject({
      points: z.array(z.number().min(-100000).max(100000)).min(8).max(4096),
      start: z.number().min(0).optional(),
      end: z.number().gt(0).optional(),
      reverse: z.boolean().optional(),
    })
    .optional()
    .describe('Each cubic segment uses x0,y0,x1,y1,x2,y2,x3,y3 in local type coordinates.'),
}
const path = z.string().min(1).max(4096)
const blendMode = z.enum(['pass through', ...blendModes])
const hueChange = {
  hue: z.int().min(-180).max(180).optional(),
  saturation: z.int().min(-100).max(100).optional(),
  lightness: z.int().min(-100).max(100).optional(),
}
const adjustFields = {
  kind: z.enum(adjustmentKinds),
  gradient: liveGradient
    .unwrap()
    .omit({
      style: true,
      angle: true,
      scale: true,
      aspectRatio: true,
      align: true,
      offsetX: true,
      offsetY: true,
    })
    .optional(),
  gradientPreset: z.int().min(0).max(4095).optional(),
  gradientLibrary: path.optional(),
  foreground: color.optional(),
  background: color.optional(),
  auto: z
    .union([
      z.strictObject({ method: z.literal('gradient'), count: z.int().min(2).max(64).optional() }),
      z.strictObject({
        method: z.literal('dominant'),
        targets: z
          .array(z.strictObject({ rank: z.int().min(1).max(6), ...hueChange }))
          .min(1)
          .max(6),
      }),
      z.strictObject({
        method: z.enum(['sample', 'neutralize']),
        x: z.int().min(0),
        y: z.int().min(0),
        radius: z.int().min(0).max(50).optional(),
        ...hueChange,
      }),
      z.strictObject({
        method: z.enum(['contrast', 'tone', 'color', 'balance', 'equalize']),
        shadows: z.number().min(0).max(49.99).optional(),
        highlights: z.number().min(0).max(49.99).optional(),
        black: z.int().min(0).max(254).optional(),
        gray: z.int().min(1).max(254).optional(),
        white: z.int().min(1).max(255).optional(),
        channel: z.string().min(1).max(12).optional(),
      }),
    ])
    .optional(),
  library: path.optional(),
  channel: z.string().min(1).max(12).optional(),
  points: curvePoints.optional(),
  curves: z
    .strictObject(
      Object.fromEntries(
        [
          'rgb',
          'gray',
          'red',
          'green',
          'blue',
          'cmyk',
          'cyan',
          'magenta',
          'yellow',
          'black',
          'lightness',
          'a',
          'b',
        ].map((k) => [k, curvePoints.optional()]),
      ),
    )
    .optional(),
  curveMode: z.enum(['points', 'pencil']).optional(),
  maps: z.record(z.string().min(1).max(12), z.array(z.int().min(0).max(255)).length(256)).optional(),
  settings: z
    .record(z.string().min(1).max(48), z.union([z.number(), z.boolean(), z.string().max(16000000)]))
    .optional()
    .describe(
      'Parameter names and values per adjustment type, including e.g. "rgb.midtoneInput", "black.midtoneInput" (CMYK), "lightness.shadowInput" (Lab), "master.saturation", "level" or "exposure".',
    ),
}
const curveCoord = z.number().min(0).max(255)
const contour = z
  .strictObject({
    name: z.string().max(255).optional(),
    curve: z
      .array(z.strictObject({ x: curveCoord, y: curveCoord, curved: z.boolean().optional() }))
      .min(2)
      .max(256),
  })
  .optional()
const fxFraction = z.number().min(0).max(1).optional()
const fxBool = z.boolean().optional()
const effectFields = {
  contour,
  shapeContour: contour,
  noise: fxFraction,
  jitter: fxFraction,
  fade: z.enum(['out', 'in', 'opaque']).optional(),
  range: fxFraction,
  source: z.enum(['edge', 'center']).optional(),
  gradient,
  method: z.enum(gradientMethods).optional(),
  antialiased: fxBool,
  invert: fxBool,
  overprint: fxBool,
  layerConceals: fxBool,
  dither: fxBool,
  antialiasGloss: fxBool,
  offsetX: z.number().min(-100).max(100).optional(),
  offsetY: z.number().min(-100).max(100).optional(),
  useShape: fxBool,
  useTexture: fxBool,
  textureDepth: z.number().min(-10).max(10).optional(),
  textureInvert: fxBool,
  soften: z.number().min(0).max(16).optional(),
  highlightColor: color.optional(),
  shadowColor: color.optional(),
  highlightOpacity: fxFraction,
  shadowOpacity: fxFraction,
  bevelStyle: z.enum(bevelStyles).optional(),
  technique: z.enum([...bevelTechniques, ...glowTechniques]).optional(),
  highlightBlendMode: z.enum(blendModes).optional(),
  shadowBlendMode: z.enum(blendModes).optional(),
  kind: z.enum(effectKeys),
  reset: z.boolean().optional(),
  useGlobalLight: z.boolean().optional(),
  duplicate: z.boolean().optional(),
  moveTo: z.int().min(0).max(9).optional(),
  index: z.int().min(0).max(9).optional(),
  enabled: z.boolean().optional(),
  remove: z.boolean().optional(),
  blendMode: z.enum(blendModes).optional(),
  color: color.optional(),
  opacity: z.number().min(0).max(1).optional(),
  size: z.number().min(0).max(500).optional(),
  angle: z.number().min(-360).max(360).optional(),
  distance: z.number().min(0).max(1000).optional(),
  spread: z.number().min(0).max(100).optional(),
  position: z.enum(['inside', 'center', 'outside']).optional(),
  from: color.optional(),
  to: color.optional(),
  scale: z.number().min(0.01).max(10).optional(),
  style: z.enum(['linear', 'radial', 'angle', 'reflected', 'diamond', 'shapeburst']).optional(),
  reverse: z.boolean().optional(),
  strength: z.number().min(0.01).max(10).optional(),
  altitude: z.number().min(0).max(90).optional(),
  direction: z.enum(['up', 'down']).optional(),
  patternId: z.string().max(256).optional(),
  align: z.boolean().optional(),
  phaseX: z.number().optional(),
  phaseY: z.number().optional(),
}
function op(kind, fields) {
  return z.strictObject({ op: z.literal(kind), ...fields })
}

// Shared by the UI, CLI, MCP execution and the operation reference.
export const operations = z
  .array(
    z.discriminatedUnion('op', [
      op('component', {
        id,
        action: z.enum(['stroke', 'fill', 'invert']),
        index: z
          .int()
          .min(0)
          .max(3)
          .describe(
            'Color component in the active pixel layer, starting at 0. Order is RGB, CMYK, Lab or gray. Alpha is preserved.',
          ),
        value: z.number().min(0).max(255).optional(),
        selection,
        ...brushReference,
        points: brushPoints.optional(),
        size: z.number().min(0.1).max(4096).optional(),
      }),
      op('channel', {
        action: z.enum(['add', 'update', 'duplicate', 'remove', 'fill', 'invert', 'stroke']),
        index: z.int().min(0).max(55).optional(),
        name,
        kind: z.enum(['selected', 'protected', 'spot']).optional(),
        color: color.optional(),
        opacity: z.number().min(0).max(1).optional(),
        origin: z
          .enum(['solid', 'red', 'green', 'blue', 'transparency', 'luminance', 'component'])
          .optional(),
        value: z.number().min(0).max(255).optional(),
        selection,
        ...brushReference,
        points: brushPoints.optional(),
        size: z.number().min(0.1).max(4096).optional(),
      }),
      op('channelToMask', { id, index: z.int().min(0).max(55), component: z.boolean().optional() }),
      op('layer', { name, above: id.optional(), label: z.enum(Object.keys(labelNames)).optional() }),
      op('targetLayer', {
        name,
        id: id.optional(),
        where: z.enum(['above', 'below', 'top', 'bottom']).optional(),
        reveal: z.boolean().optional(),
      }),
      ...Object.entries(analysisFields).map(([k, fields]) => op(k, fields)),
      op('scaleMarker', {
        name,
        color: color.optional(),
        length: z.number().min(1e-12).max(1e12),
        thickness: z.int().min(1).max(1024).optional(),
        fontSize: z.number().min(1).max(1024).optional(),
        font: name,
        caption: z.boolean().optional(),
        text: name,
        margin: z.int().min(0).max(16384).optional(),
        corner: z.enum(['top-left', 'top-right', 'bottom-left', 'bottom-right']).optional(),
        ...position,
      }),
      op('metadata', metadataFields),
      op('rebuildComposite', { restoreText: z.union([z.boolean(), z.literal('fit')]).optional() }),
      op('checkpoint', {
        action: z.enum(['mark', 'restore', 'remove']),
        name: z.string().trim().min(1).max(255),
        replace: z.boolean().optional(),
      }),
      ...layerSchemas(op, id, name),
      op('timeline', {
        action: z.enum(timelineActions),
        id: id.optional(),
        kind: z.enum(Object.keys(keyTracks)).optional(),
        fps: z.number().min(1).max(240).optional(),
        frame: z.int().nonnegative().optional(),
        interpolation: z.enum(interpolationNames).optional(),
        mode: z.enum(onionModes).optional(),
        linkPath: path.optional(),
        effect: z.strictObject(effectFields).optional(),
        ...Object.fromEntries(
          [
            'x',
            'y',
            'rotation',
            'scaleX',
            'scaleY',
            'skewX',
            'skewY',
            'angle',
            'altitude',
            'value',
            'time',
            'duration',
            'workIn',
            'workOut',
            'start',
            'inTime',
            'outTime',
            'to',
            'minOpacity',
            'maxOpacity',
            'level',
          ].map((k) => [k, z.number().optional()]),
        ),
        ...Object.fromEntries(
          ['before', 'after', 'spacing', 'repeats', 'group', 'index'].map((k) => [
            k,
            z.int().nonnegative().optional(),
          ]),
        ),
        ...Object.fromEntries(
          ['enabled', 'muted', 'muteGroup', 'remove', 'clearStyle'].map((k) => [k, z.boolean().optional()]),
        ),
      }),
      op('frame', {
        action: z.enum(frameActions),
        ids: z.array(id).min(1).optional(),
        frameId: z.int().optional(),
        index: z.int().nonnegative().optional(),
        indices: z.array(z.int().nonnegative()).min(1).max(4096).optional(),
        to: z.int().nonnegative().optional(),
        count: z.int().min(1).max(512).optional(),
        repeats: z.int().min(0).max(65535).optional(),
        delay: z.number().min(0).max(655.35).optional(),
        dispose: z.enum(disposalModes).optional(),
        globalAngle: z.int().min(-360).max(360).optional(),
        globalAltitude: z.int().min(0).max(90).optional(),
        ...Object.fromEntries(
          [
            ...flagNames,
            'wrap',
            'all',
            'reverse',
            'replace',
            'opacity',
            'effects',
            'position',
            'visible',
          ].map((k) => [k, z.boolean().optional()]),
        ),
      }),
      op('comp', {
        action: z.enum(compActions),
        record: z
          .array(z.enum(['visibility', 'position', 'appearance', 'smart']))
          .min(1)
          .optional(),
        ...compRef,
        name,
        comment: z.string().max(8192).optional(),
        ids: z.array(id).min(1).optional(),
        visibility: z.boolean().optional(),
        position: z.boolean().optional(),
        appearance: z.boolean().optional(),
        smart: z.boolean().optional(),
        to: z.int().nonnegative().optional(),
      }),
      op('smartComp', { id, ...compRef }),
      op('adjustment', { ...adjustFields, name, above: id.optional() }),
      op('editAdjustment', { id, ...adjustFields }),
      op('editCurves', { id, points: curvePoints }),
      op('image', { path, name, ...position, above: id.optional() }),
      ...variableSchemas(op, id),
      ...smartOperations(op, id, name, path),
      ...selectionOperations(op, id, color, name, selection),
      ...geometrySchemas(op, id, color, dimension),
      ...filterOperations(op, id, color, selection, path),
      op('colorTable', {
        palette: z.array(color).min(1).max(256).optional(),
        paletteFile: path.optional(),
        transparent: z.int().min(-1).max(255).optional(),
        changes: z
          .array(z.strictObject({ index: z.int().min(0).max(255), color }))
          .min(1)
          .max(256)
          .optional(),
      }),
      op('convertMode', {
        mode: z
          .enum(['RGB', 'Grayscale', 'CMYK', 'Lab', 'Duotone', 'Bitmap', 'Indexed', 'Multichannel'])
          .optional(),
        depth: z.union([z.literal(1), z.literal(8), z.literal(16), z.literal(32)]).optional(),
        inks: z
          .array(
            z.strictObject({
              name: z.string().min(1).max(63),
              color,
              curve: z
                .array(z.number().min(0).max(100).nullable())
                .length(13)
                .optional()
                .describe(
                  'Output percent at 0, 5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 95, 100 percent. Interior nulls interpolate.',
                ),
            }),
          )
          .min(1)
          .max(4)
          .optional(),
        overprints: z
          .array(color.nullable())
          .max(11)
          .optional()
          .describe('Ordered by ascending ink bit mask, starting at 3. Use null for automatic mixing.'),
        inkFile: path.optional().describe('Project-relative ADO preset.'),
        paletteMethod: z.enum(paletteMethods).optional(),
        colors: z.int().min(2).max(256).optional(),
        forced: z.array(color).max(256).optional(),
        palette: z.array(color).min(1).max(256).optional(),
        paletteFile: path.optional(),
        transparency: z.boolean().optional(),
        transparent: z.int().min(0).max(255).optional(),
        amount: z.number().min(0).max(1).optional(),
        preserveExact: z.boolean().optional(),
        matte: z.union([color, z.literal('none')]).optional(),
        dithering: z
          .enum(['none', 'diffusion', 'noise', 'pattern', 'threshold', 'halftone', 'custom'])
          .optional(),
        threshold: z.int().min(0).max(255).optional(),
        dropChannels: z.boolean().optional(),
        frequency: z.number().min(0.01).max(10000).optional(),
        screenShape: z.enum(screenShapes).optional(),
        screenAngle: z.number().min(-360).max(360).optional(),
        patternId: name,
        patternScale: z.number().min(0.01).max(100).optional(),
        profile: name,
        profileFile: path.optional(),
        intent: z.enum(colorIntents).optional(),
        black: z.boolean().optional(),
        flatten: z
          .boolean()
          .optional()
          .describe(
            'Explicitly discard layers and timelines after compositing while preserving auxiliary channels.',
          ),
        dither: z.boolean().optional(),
        sourceChannels: z.array(z.int().min(0).max(55)).min(1).max(4).optional(),
        toning: z.enum(['exposure', 'compress', 'equalize', 'local']).optional(),
        exposure: z.number().min(-32).max(32).optional(),
        gamma: z.number().min(0.1).max(10).optional(),
        strength: z.number().min(0).max(4).optional(),
        radius: z.int().min(1).max(500).optional(),
        detail: z.number().min(0).max(4).optional(),
      }),
      op('colorProfile', {
        action: z.enum(['assign', 'convert', 'discard', 'working', 'resetWorking']),
        space: z.enum(['RGB', 'CMYK', 'Grayscale', 'Spot']).optional(),
        profile: name,
        profileFile: path.optional(),
        intent: z.enum(colorIntents).optional(),
        black: z.boolean().optional(),
        flatten: z
          .boolean()
          .optional()
          .describe(
            'Explicitly merge all visible layers into a single raster for color conversion. Omits hidden and non-pixel content.',
          ),
      }),
      op('text', { text, ...position, ...style, name, above: id.optional() }),
      op('shape', {
        ...shapeFields,
        name,
        above: id.optional(),
        unit: z.enum(['pixels', 'points', 'percent']).optional(),
        maskSelection: z.boolean().optional(),
      }),
      op('editShape', { ...shapeFields, id }),
      op('vectorMask', { ...maskFields, id }),
      op('path', { ...pathFields, id: id.optional(), name }),
      op('rect', { ...box, color: pixelColor, name, above: id.optional() }),
      op('ellipse', { ...box, color: pixelColor, name, above: id.optional(), antialias: z.boolean().optional() }),
      op('group', { ids: z.array(id).min(1), name, label: z.enum(Object.keys(labelNames)).optional() }),
      op('set', {
        id,
        name,
        visible: z.boolean().optional(),
        opacity: z.number().min(0).max(1).optional(),
        blendMode: blendMode.optional(),
        fillOpacity: z.number().min(0).max(1).optional(),
        clipping: z.boolean().optional(),
      }),
      op('move', { id, x: coordinate, y: coordinate, autoNest: z.boolean().optional() }),
      op('replaceText', {
        find: text,
        replacement: z.string().max(65535),
        ids: z.array(id).min(1).max(512).optional(),
        matchCase: z.boolean().optional(),
        wholeWord: z.boolean().optional(),
      }),
      op('replaceFont', {
        find: z.string().min(1).max(127),
        replacement: z.string().min(1).max(127),
        ids: z.array(id).min(1).max(512).optional(),
      }),
      op('mapFonts', {
        mapping: z.array(z.strictObject({
          from: z.string().min(1).max(255),
          to: z.string().min(1).max(127),
          glyphs: z.string().min(1).max(8192).optional(),
        })).min(1).max(512),
        ids: z.array(id).min(1).max(512).optional(),
      }),
      op('editText', { id, text: text.optional(), ...position, ...style }),
      ...['delete', 'raise', 'lower', 'removeMask', 'invertMask'].map((kind) => op(kind, { id })),
      op('mask', { id, ...box }),
      op('maskOptions', {
        id,
        density: z.number().min(0).max(1).optional(),
        feather: z.number().min(0).max(1000).optional(),
        disabled: z.boolean().optional(),
      }),
      op('layerStyle', {
        action: z.enum(styleActions),
        library: path.optional(),
        index: z.int().min(0).max(9999).optional(),
        blending: z.boolean().optional(),
        id: id.optional(),
        ids: z.array(id).min(1).max(10000).optional(),
        sourceId: id.optional(),
        visible: z.boolean().optional(),
        factor: z.number().min(0.01).max(10).optional(),
        angle: z.int().min(-360).max(360).optional(),
        altitude: z.int().min(0).max(90).optional(),
      }),
      op('effect', { id, ...effectFields }),
      op('maskStroke', {
        id,
        ...brushReference,
        points: brushPoints,
        size: z.number().min(0.1).max(4096),
        value: z.int().min(0).max(255),
        selection,
      }),
      op('resizeLayer', { id, ...box }),
      op('pattern', {
        action: z.enum(['define', 'import', 'smooth']),
        target: z.enum(['fill', 'overlay', 'stroke']).optional(),
        id: id.optional(),
        selection,
        name,
        library: path.optional(),
        index: z.int().min(0).max(4095).optional(),
      }).describe(
        'Define from selection (id for layer) or import PAT by index. Use @last. For legacy scaling, smooth needs id and target fill, overlay or stroke (optional index).',
      ),
      op('patternLayer', {
        id: id.optional(),
        above: id.optional(),
        name,
        selection,
        patternId: z.string().min(1).max(255).optional(),
        scale: z.number().min(0.01).max(100).optional(),
        angle: z.number().min(-3600).max(3600).optional(),
        linked: z.boolean().optional(),
        x: z.number().optional(),
        y: z.number().optional(),
        opacity: z.number().min(0).max(1).optional(),
        blendMode: z.enum(blendModes).optional(),
      }).describe(
        'Create a native pattern fill. Supply id to edit a pattern layer. Scale 1 is 100%, x/y are phase in pixels.',
      ),
      ...areaSchemas(op, id, selection, color, name, coordinate),
      op('clear', { id, selection }),
      op('filter', {
        id,
        filter: z.enum(['grayscale', 'invert', 'brightness', 'contrast', 'saturate', 'blur']),
        value: z.number().min(0).max(100).optional(),
      }),
      retouchSchema(op, id, selection, color),
      repairSchema(op, id, selection, name),
      contentScaleSchema(op, id, selection, name),
      op('stroke', {
        id,
        ...brushReference,
        points: brushPoints,
        color: pixelColor,
        size: z.number().min(0.1).max(4096),
        erase: z.boolean().optional(),
        selection,
      }),
    ]),
  )
  .max(256)
  .describe(
    'Layer id from inspect, $base for the initial bottom layer or $1 for operation 1 result. Pixels from top left, text y is baseline. brightness/contrast/saturate 0..4, blur 0..100px.',
  )

const tiffOptions = z.strictObject({
  compression: z.enum(['zip', 'lzw', 'packbits', 'none', 'jpeg']).optional(),
  quality: z.int().min(1).max(100).optional(),
  byteOrder: z.enum(['little', 'big']).optional(),
  layout: z.enum(['chunky', 'planar']).optional(),
  predictor: z.boolean().optional(),
  layers: z.boolean().optional().describe('Keep native Photoshop layers by default.'),
  tileSize: z.literal([16, 32, 64, 128, 256, 512, 1024]).optional(),
  rowsPerStrip: z.int().min(1).max(16384).optional(),
})
const source = {
  input: path.describe('Project-relative image or document.'),
  page: pdfPage,
  pdf: pdfImport.optional(),
  expect: z
    .string()
    .regex(/^[a-f0-9]{64}$/i)
    .optional()
    .describe('SHA-256 from inspect to reject stale edits.'),
}
const psdCopy = {
  protectAdjustments: z.boolean().optional().describe(
    'Embed at-risk adjustments, gradients with more than 100 color or opacity stops, and their inputs in one smart object. PSD/PSB copies only. Edit its contents in PhotoSuper. Incompatible with appearance.',
  ),
  appearance: z.boolean().optional().describe(
    'PSD/PSB only. Save a separate merged image with the native mode, bit depth, transparency and extra channels. The copy contains no editable source layers. Omit to keep layers.',
  ),
  photoshopInks: z.boolean().optional().describe(
    'Layered CMYK PSD/PSB only. Adjust gradient-map ink words in the copy so Photoshop reads the nearest 0.01 percent. Embedded sources are unchanged.',
  ),
  photoshop16: z.boolean().optional().describe(
    'Only for 16-bit PSD/PSB copies. Round outer layer and composite channels to Photoshop working levels (at most one file unit). Omit to preserve native precision.',
  ),
}
const destination = {
  format: z.enum(['PSD', 'PSB', 'TIFF', 'PDF']).optional(),
  pdfExport: pdfOutput.optional(),
  tiff: tiffOptions.optional(),
  output: path
    .optional()
    .describe(
      'New layered .pdf, .tif/.tiff, .psd or .psb. The extension selects the format. Required unless dryRun.',
    ),
  dryRun: z
    .boolean()
    .optional()
    .describe('Test edits in memory and preview the re-opened PSD without writing any file.'),
}

const actionOptions = {
  action: actionSource,
  index: z
    .int()
    .min(0)
    .max(255)
    .optional()
    .describe('Zero-based action index within an ATN or JSON set. Omit to inspect the set.'),
  expectAction: source.expect,
  allowFiles: z
    .boolean()
    .optional()
    .describe(
      'Explicitly allow action steps to read local assets under the project. Omit for normal actions.',
    ),
  acknowledge: actionValues.acknowledge.describe(
    'Confirm that you inspected all interactive steps and their messages.',
  ),
}
const largeTarget = {
  layer: z.int().min(0).max(32767).optional(),
  mask: z.enum(['user', 'real']).optional(),
  channel: z.int().min(-1).max(55).optional(),
}
const largeRegion=z.array(z.int().min(0).max(300000)).length(4)
const largePatch={
 kind: z.enum(['smart', 'pixel']).optional(),
 wrap: z.boolean().optional(),
 name,
}
const largeStep=z.strictObject({...largeTarget,...largePatch,region:largeRegion,ops:operations})
export const commands = {
  inpaint: z.strictObject({
    input: path, expect:source.expect,
    region: z.tuple([z.int().min(0),z.int().min(0),z.int().positive(),z.int().positive()]).optional(),
    smart: z.boolean().optional(), ops:operations.optional(),
    provider:z.enum(['local','openai','compatible','file']).optional(),
    feather:z.number().min(0).max(64).optional(), context:z.int().min(0).max(2048).optional(),
    image:path.optional(), prompt:z.string().trim().min(1).max(4000).optional(),
    quality:z.enum(['low','medium','high']).optional(),
    plan:z.string().regex(/^[0-9a-f]{64}$/).optional(),
    packet:path.optional(), output:path.optional(), dryRun:z.boolean().optional(),
  }),
  shortcuts: shortcutsSchema(path),
  variables: variableSchema(path, source, operations),
  lut: lutCommandSchema(path, source, operations),
  hdr: hdrCommand(source, destination, operations),
  combine: combineCommand(source, destination, operations, name, color, dimension),
  large: z.strictObject({
    input: path,
    expect: source.expect,
    checksum: z.boolean().optional(),
    offset: z.int().min(0).max(32767).optional(),
    limit: z.int().min(1).max(500).optional(),
    ...largeTarget,
    region: largeRegion.optional(),
    regions: z.array(largeStep).min(1).max(64).optional(),
    maxSize: dimension.optional(),
    ops: operations.optional(),
    rename: name,
    convert: z.boolean().optional(),
    thumbnail: z.boolean().optional(),
    writeBack: z.boolean().optional(),
    ...largePatch,
    dryRun: z.boolean().optional(),
    output: path.optional(),
  }),
  measure: z.strictObject({
    ...source,
    ...measureFields,
    ops: operations.optional(),
    output: path.optional(),
  }),
  metadata: z.strictObject({
    ...source,
    input: path.optional(),
    output: path.optional(),
    dryRun: z.boolean().optional(),
    gps: z.boolean().optional(),
    details: z.boolean().optional(),
    format: z.enum(['template', 'packet', 'rights']).optional(),
    template: path.optional(),
    ops: z.array(metadataStep).max(256).optional(),
  }),
  raw: z.strictObject({
    input: path.optional(),
    page: source.page,
    expect: source.expect,
    id: z.int().nonnegative().optional(),
    scope: z.enum(['all', 'instance']).optional(),
    info: z.boolean().optional(),
    field: z.string().min(1).max(64).optional(),
    settings: z.record(z.string(), z.unknown()).optional(),
    xmp: path.optional(),
    embeddedXmp: z.boolean().optional(),
    dcp: path.optional(),
    maxSize: z.int().min(1).max(16384).optional(),
    extract: z.enum(['source', 'dcp']).optional(),
    replaceEdited: z.boolean().optional(),
    ops: operations.optional(),
    output: path.optional(),
    dryRun: z.boolean().optional(),
    tiff: tiffOptions.optional(),
  }),
  eps: z.strictObject({
    ...source,
    proof: z
      .union([z.enum(['composite', 'total']), z.int().min(0).max(55)])
      .optional()
      .describe('Dry run shows a composite, CMYK total ink or one zero-based separation.'),
    inkLimit: z
      .number()
      .min(0)
      .max(400)
      .optional()
      .describe('CMYK coverage threshold in percent. Excludes spot plates.'),
    ops: operations.optional(),
    settings: z
      .strictObject({
        format: z.enum(['eps', 'dcs1', 'dcs2', 'dcs2files']).optional(),
        encoding: z.enum(['binary', 'hex', 'ascii85', 'jpeg']).optional(),
        preview: z.enum(['none', 'tiff', 'epsi']).optional(),
        quality: z.int().min(1).max(100).optional(),
        clip: z.boolean().optional(),
        resolution: z.number().min(1).max(32000).optional(),
        metadata: z.boolean().optional(),
        profile: z.boolean().optional(),
        original: z.boolean().optional(),
        includeChannels: z
          .boolean()
          .optional()
          .describe('Print non-spot channels as named inks in DCS 2.0. May reveal saved selections.'),
        convert: z.boolean().optional().describe('Allow 8-bit or color mode conversion in this copy.'),
      })
      .optional(),
    output: path.optional(),
    dryRun: z.boolean().optional(),
  }),
  pdf: pdfCommand(source, operations, path),
  tiff: z.strictObject({
    input: path.optional(),
    inputs: z
      .array(z.strictObject({ ...source, name: z.string().min(1).max(256).optional() }))
      .min(1)
      .max(256)
      .optional(),
    output: path.optional(),
    tiff: tiffOptions.optional(),
    dryRun: z.boolean().optional(),
  }),
  action: z.strictObject({
    ...source,
    input: source.input.optional().describe('Omit to inspect action data without executing it.'),
    ...actionValues,
    ...actionOptions,
    ...destination,
    output: path
      .optional()
      .describe(
        'New .psd, .psb, .pdf or .tif with input. Without input, convert action data to a new .atn or .json.',
      ),
  }),
  batch: z.strictObject({
    ...actionOptions,
    jobs: z
      .array(
        z.strictObject({
          ...source,
          active: actionValues.active,
          params: actionValues.params,
          targets: actionValues.targets,
          name,
        }),
      )
      .min(1)
      .max(256)
      .optional(),
    data: path
      .optional()
      .describe(
        'Project-relative UTF-8 .csv or .tsv with parameter columns, optional $name and $input. Use instead of jobs.',
      ),
    template: path.optional().describe('Common input for a data table. Required unless $input was supplied.'),
    format: z.enum(['layered', 'psd', 'psb', 'png', 'jpg', 'webp']).optional(),
    maxSize: dimension.optional(),
    dryRun: destination.dryRun,
    output: path
      .optional()
      .describe('New ZIP with all outputs, a contact sheet and report. Required unless dryRun.'),
  }),
  operations: z.strictObject({
    kind: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe(
        'Filter or adjustment name, English ID or Chinese label. Includes nested params, settings and example.',
      ),
    mode: z
      .enum(['RGB', 'CMYK', 'Grayscale', 'Lab'])
      .optional()
      .describe('Optional color mode for an adjustment kind.'),
    query: z
      .string()
      .trim()
      .min(1)
      .max(160)
      .optional()
      .describe(
        'Search names, Chinese labels, actions, filter names or fields. Omit all inputs for a compact index.',
      ),
    op: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe('Exact op. Returns fields and an example with its prerequisites.'),
    field: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe('With op, request one exact field schema, including nested options.'),
    full: z.boolean().optional().describe('With op, include its complete JSON schema.'),
  }),
  tone: z.strictObject({
    colors: z.boolean().optional(),
    points: z
      .array(z.tuple([z.int().min(0), z.int().min(0), z.int().min(0).max(50).optional()]))
      .min(1)
      .max(64)
      .optional(),
    input: path.optional(),
    page: z.int().positive().optional(),
    library: path.optional(),
    id: z.int().nonnegative().optional(),
    channel: z.string().min(1).max(12).optional(),
    source: z.enum(['image', 'through', 'below', 'layer']).optional(),
    low: z.int().min(0).max(255).optional(),
    high: z.int().min(0).max(255).optional(),
    weighted: z.boolean().optional(),
    bins: z.boolean().optional(),
    plate: z.int().nonnegative().optional(),
    output: path.optional(),
    ops: operations.optional(),
  }),
  styles: z.strictObject({
    document: path.optional(),
    library: path.optional(),
    index: z.int().min(0).max(9999).optional(),
    output: path.optional(),
    effectsOnly: z.boolean().optional(),
  }),
  patterns: z.strictObject({
    library: path.optional(),
    document: path.optional(),
    index: z.int().min(0).max(4095).optional(),
    output: path.optional(),
    gimp: z.boolean().optional(),
  }),
  gradients: z.strictObject({
    library: path.optional(),
    document: path.optional(),
    sample: z.int().min(2).max(64).optional(),
    index: z.int().min(0).max(4095).optional(),
    output: path.optional(),
  }),
  brushes: z.strictObject({
    library: path.optional(),
    index: z.int().min(0).max(511).optional(),
    output: path.optional(),
  }),
  duotone: z.strictObject({ library: path.optional(), document: path.optional(), output: path.optional() }),
  table: z.strictObject({ library: path.optional(), document: path.optional(), output: path.optional() }),
  profiles: z.strictObject({
    space: z.enum(['RGB', 'CMYK', 'Grayscale', 'Spot']).optional(),
    profile: name,
    file: path.optional(),
    document: path.optional(),
    output: path.optional(),
  }),
  filters: z.strictObject({ kind: filterKind.optional() }),
  migrate: z.strictObject({
    inputs: z.array(path).min(1).max(4096),
    assets: z.array(path).max(16384).optional(),
    preset: path.optional(),
    previews: z.boolean().optional(),
    rebuildPreviews: z.enum(['flagged', 'all']).optional().describe('Rebuild suspect or all eligible merged previews.'),
    restoreText: z.union([z.boolean(), z.literal('fit')]).optional()
      .describe('Restore missing text in place (true) or fit clipped text to the page (fit).'),
    protectAdjustments: z.boolean().optional(),
    workingProfile: path.optional().describe('Temporary ICC/PSD/CSF for untagged CMYK.'),
    output: path.optional(),
    dryRun: z.boolean().optional(),
  }),
  package: z.strictObject({
    ...source, output: path,
    links: z.array(z.strictObject({ id: z.int().nonnegative(), path })).max(2048).optional()
      .describe('Explicit local material for each linked source. Supply one layer ID per shared reference.'),
  }),
  inspect: z.strictObject({
    ...source,
    migration: z.boolean().optional().describe('Include layer risks, local font family matches and embedded or external asset inventory. Does not follow links.'),
    roundtrip: z.boolean().optional().describe('Encode and reopen a PSD or PSB in memory. Checks structure and visible pixel differences locally.'),
  }),
  objects: z.strictObject({
    ...source,
    id: z.int().nonnegative().optional(),
    threshold: z.number().min(.2).max(1).optional().describe('Detection threshold. Default 0.45.'),
  }),
  faces: z.strictObject({
    ...source,
    id: z.int().nonnegative().optional(),
    engine: z.enum(['auto', 'offline', 'portable', 'vision']).optional(),
  }),
  selection: z.strictObject({
    ...source,
    ops: operations,
    view: z.enum(selectionViews).optional(),
    output: path.optional(),
    maxSize: dimension.optional(),
  }),
  extract: z.strictObject({
    ...source,
    adjustmentSource: z.boolean().optional().describe('Protected object source layers.'),
    id: z.int().nonnegative(),
    mesh: z
      .int()
      .min(0)
      .max(2047)
      .optional()
      .describe('Liquify filter index for .msh.'),
    output: path.describe('New file matching source format.'),
  }),
  compare: z.strictObject({
    ...source,
    redrawShapes: z.boolean().optional()
      .describe('Compare ordinary layers with a redraw from live paths, fills and strokes. Use without against.'),
    against: path
      .optional()
      .describe('Second image or PSD. Omit to compare embedded composite to reconstructed layers.'),
    output: path.optional().describe('Optional new PNG of amplified differences.'),
    tolerance: z.int().min(0).max(255).optional(),
    gain: z.number().min(1).max(64).optional(),
  }),
  animate: z.strictObject({
    ...source,
    output: path.describe('New .gif, .png/.apng, .mp4 or .webm'),
    from: z.number().nonnegative().optional(),
    to: z.number().positive().optional(),
    fps: z.number().min(1).max(240).optional(),
    audio: path
      .optional()
      .describe(
        'Explicit MP3, WAV or AIFF in the workspace. The PSD’s audio references are never opened automatically.',
      ),
    maxSize: dimension.optional(),
    start: z.int().nonnegative().optional(),
    end: z.int().nonnegative().optional(),
    colors: z.int().min(2).max(256).optional(),
    repeats: z.int().min(0).max(65535).optional(),
  }),
  export: z.strictObject({
    ...source,
    group: z.enum(exportGroups),
    html: z
      .boolean()
      .optional()
      .describe('Include a static responsive index.html and automatic slices for web export.'),
    includeAuto: z.boolean().optional(),
    sliceIds: z.array(z.int().nonnegative()).min(1).max(4096).optional(),
    format: z.enum(outputTypes).optional(),
    maxSize: dimension.optional(),
    output: path.describe('New .zip file containing numbered exports'),
  }),
  render: z.strictObject({
    ...source,
    jpeg: z.strictObject({
      quality: z.number().int().min(1).max(100).optional(),
      sampling: z.enum(['444', '422', '420']).optional(),
      progressive: z.boolean().optional(),
      paths: z.boolean().optional(),
    }).optional(),
    pngDepth: z.union([z.literal(8), z.literal(16)]).optional()
      .describe('Straight-alpha PNG precision for a full document written to a .png file.'),
    metadata: z
      .enum(rasterInfoModes)
      .optional()
      .describe('Default none. All includes GPS and potentially private metadata.'),
    colorSpace: z.enum(['srgb', 'document', 'untagged']).optional(),
    workingProfile: path.optional().describe('Temporary ICC/PSD/CSF for untagged CMYK.'),
    proof: path.optional(),
    intent: z.enum(colorIntents).optional(),
    paper: z.boolean().optional(),
    black: z.boolean().optional(),
    gamut: z.boolean().optional(),
    warningColor: color.optional(),
    preserveNumbers: z.boolean().optional(),
    slice: z.int().nonnegative().optional(),
    slices: z.boolean().optional(),
    artboard: z.int().nonnegative().optional(),
    boards: z.boolean().optional(),
    time: z.number().nonnegative().optional(),
    frame: z.int().nonnegative().optional(),
    storyboard: z.boolean().optional(),
    comp: name,
    compId: z.int().optional(),
    sheet: z.boolean().optional().describe('Contact sheet of all layer comps with labels.'),
    recompose: z
      .boolean()
      .optional()
      .describe('Force reconstruction from separate layers instead of the embedded merged image.'),
    output: path.optional().describe('New PNG, JPEG or WebP. Omit for inline PNG preview.'),
    maxSize: dimension
      .optional()
      .describe('Cap the longer edge in pixels. Inline preview defaults to 1024, up to 2048.'),
  }),
  apply: z.strictObject({
    ...source,
    ...destination,
    ...psdCopy,
    ops: operations,
  }),
  new: z.strictObject({
    width: dimension,
    height: dimension,
    background: color.optional(),
    mode: z.enum(['RGB', 'Grayscale', 'CMYK', 'Lab']).optional(),
    depth: z.union([z.literal(8), z.literal(16), z.literal(32)]).optional(),
    resolution: z.number().min(1).max(32000).optional(),
    ...destination,
    ...psdCopy,
    ops: operations.optional(),
  }),
}

export function validate(command, input) {
  const result = commands[command].safeParse(input)
  if (!result.success) {
    const details = result.error.issues.slice(0, 4).map((issue) => {
      const i = issue.path[0] === 'ops' ? issue.path[1] : undefined
      const op = input?.ops?.[i]?.op
      const hint =
        typeof op === 'string' && /^[A-Za-z][A-Za-z0-9]{0,48}$/.test(op)
          ? ' See photosuper_operations with op="' + op + '".'
          : ''
      return (issue.path.join('.') || command) + ' — ' + issue.message + hint
    })
    fail('INVALID_ARGUMENT', details.join('\n'))
  }
  return result.data
}
