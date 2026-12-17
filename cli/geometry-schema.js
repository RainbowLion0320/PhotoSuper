import { z } from 'zod'
import { projections } from '../core/align-graph.js'
import { blendMethods } from '../core/blend-maps.js'
import { extentChoices } from '../core/align-doc.js'
import { anchors, resamplers } from '../core/geometry-plan.js'
import { sliceActions, sliceTypes, slicePositions, sliceEdges, hAlign, vAlign } from '../core/slices.js'
import { contentFits } from '../core/artboard-layout.js'
import { boardFlags, boardActions } from '../core/artboards.js'
import { guideDirections } from '../core/page-settings.js'
export function geometrySchemas(op, id, color, dimension) {
  const flag = z.boolean().optional()
  const coordinate = z.number().min(-100000).max(100000)
  const resolution = z.number().min(1).max(32000).optional()
  const angle = z.number().min(-36000).max(36000).optional()
  const quad = z.array(coordinate).length(8).optional()
  const interpolation = z.enum(resamplers).optional()
  const background = z.union([color, z.literal('transparent')]).optional()
  const sides = z.number().min(-16383).max(16384)
  const measurement = z
    .enum(['pixels', 'points', 'percent'])
    .optional()
    .describe(
      'Size in pixels (default), print points at playback resolution, or percent of the current document. Pixel dimensions must be integers.',
    )
  const length = z.number().positive().max(16384).optional()
  return [
    op('imageSize', {
      width: length,
      height: length,
      unit: measurement,
      resolution,
      resample: flag,
      interpolation,
      scaleStyles: flag,
    }),
    op('canvasSize', {
      unit: measurement,
      width: sides,
      height: sides,
      anchor: z.enum(anchors).optional(),
      relative: flag,
      background,
    }),
    op('rotateCanvas', { angle, flipX: flag, flipY: flag, expand: flag, interpolation, background }),
    op('crop', {
      x: coordinate.optional(),
      y: coordinate.optional(),
      width: dimension.optional(),
      height: dimension.optional(),
      quad,
      angle,
      outputWidth: dimension.optional(),
      outputHeight: dimension.optional(),
      resolution,
      keepSelection: flag,
      deletePixels: flag.describe(
        'Defaults to false. Retain pixels outside canvas unless explicitly enabled for pixel layers.',
      ),
      scaleStyles: flag,
      interpolation,
      background,
    }),
    op('trim', {
      basedOn: z.enum(['transparent', 'topLeft', 'bottomRight']).optional(),
      tolerance: z.int().min(0).max(255).optional(),
      top: flag,
      bottom: flag,
      left: flag,
      right: flag,
      deletePixels: flag,
    }),
    op('revealAll', {}),
    op('autoBlend', {
      ids: z.array(id).min(2).max(64),
      reference: id.optional(),
      method: z.enum(blendMethods).optional(),
      seamless: flag.describe('Match overlap color with clipped adjustments in RGB or grayscale.'),
      trim: flag.describe('Crop to the largest covered rectangle while keeping layer pixels.'),
      feather: z.number().min(0).max(512).optional(),
      radius: z.number().min(0.25).max(200).optional(),
      strength: z.number().min(0.1).max(24).optional(),
    }),
    op('autoAlign', {
      ids: z.array(id).min(2).max(64),
      reference: id
        .optional()
        .describe('Choose one reference layer. Defaults to the locked or central frame.'),
      projection: z.enum(projections).optional(),
      accuracy: z.enum(['quick', 'normal', 'fine']).optional(),
      extent: z
        .enum(extentChoices)
        .optional()
        .describe('Canvas: extend (default), keep, bounds of aligned layers, or largest common rectangle.'),
      fov: z
        .number()
        .min(10)
        .max(155)
        .optional()
        .describe('Reference horizontal field of view for curved projections, in degrees.'),
      interpolation: z.enum(['nearest', 'bilinear', 'bicubic']).optional(),
      scaleStyles: flag,
      controls: z
        .array(
          z.strictObject({
            id,
            reference: id,
            points: z
              .array(z.array(z.number().min(0).max(16384)).length(4))
              .min(1)
              .max(200),
          }),
        )
        .max(128)
        .optional()
        .describe(
          'Optional correspondences. Each [x,y,u,v] maps local pixels of id to local pixels of reference.',
        ),
    }),
    op('transform', {
      autoNest: flag,
      id: id.optional(),
      ids: z.array(id).min(1).max(512).optional(),
      target: z.enum(['layers', 'selection', 'mask']).optional(),
      copy: flag,
      linked: flag,
      x: coordinate.optional(),
      y: coordinate.optional(),
      width: dimension.optional(),
      height: dimension.optional(),
      rotation: angle,
      quad,
      matrix: z.array(coordinate).length(6).optional(),
      offset: z
        .array(coordinate)
        .length(2)
        .optional()
        .describe('Relative x,y movement after scaling and rotation.'),
      offsetUnit: measurement,
      scalePercent: z
        .array(z.number().min(0.001).max(100000))
        .length(2)
        .optional()
        .describe('Width and height percentages around the current center.'),
      flipX: flag,
      flipY: flag,
      scaleStyles: flag,
      interpolation,
    }),
    op('slice', {
      action: z.enum(sliceActions),
      id: id.optional(),
      boardId: id.optional(),
      sliceId: id.optional(),
      sliceIds: z.array(id).min(1).max(4096).optional(),
      x: z.int().min(-1000000).max(1000000).optional(),
      y: z.int().min(-1000000).max(1000000).optional(),
      width: dimension.optional(),
      height: dimension.optional(),
      columns: z.int().min(1).max(4096).optional(),
      rows: z.int().min(1).max(4096).optional(),
      name: z.string().max(255).optional(),
      baseName: z.string().max(255).optional(),
      replace: flag,
      type: z.enum(sliceTypes).optional(),
      where: z.enum(slicePositions).optional(),
      edge: z.enum(sliceEdges).optional(),
      url: z.string().max(4096).optional(),
      target: z.string().max(4096).optional(),
      message: z.string().max(4096).optional(),
      altTag: z.string().max(4096).optional(),
      cellText: z.string().max(65535).optional(),
      cellTextIsHTML: flag,
      horizontalAlignment: z.enum(hAlign).optional(),
      verticalAlignment: z.enum(vAlign).optional(),
      background: z.union([color, z.enum(['none', 'matte'])]).optional(),
    }),
    op('artboard', {
      action: z.enum(boardActions),
      contentFit: z.enum(contentFits).optional(),
      focus: z.array(z.number().min(0).max(1)).length(2).optional(),
      sizes: z
        .array(
          z.strictObject({
            width: dimension,
            height: dimension,
            name: z.string().trim().min(1).max(255).optional(),
            preset: z.string().max(255).optional(),
          }),
        )
        .min(1)
        .max(24)
        .optional(),
      id: id.optional(),
      ids: z.array(id).min(1).max(4096).optional(),
      name: z.string().trim().min(1).max(255).optional(),
      preset: z.string().max(255).optional(),
      width: dimension.optional(),
      height: dimension.optional(),
      x: z.int().min(-100000).max(100000).optional(),
      y: z.int().min(-100000).max(100000).optional(),
      background: z.union([color, z.enum(['transparent', 'white', 'black'])]).optional(),
      columns: z.int().min(1).max(4096).optional(),
      gap: z.int().min(0).max(8192).optional(),
      ...Object.fromEntries(
        [...boardFlags, 'expand', 'fit', 'moveContents', 'scaleContents', 'scaleStyles', 'independent'].map(
          (k) => [k, flag],
        ),
      ),
    }),
    op('guide', {
      boardId: id.optional(),
      action: z.enum(['add', 'move', 'remove', 'layout', 'clear']),
      index: z.int().min(0).max(9999).optional(),
      direction: z.enum(guideDirections).optional(),
      location: coordinate.optional(),
      color: color.optional(),
      columns: z.int().min(0).max(256).optional(),
      rows: z.int().min(0).max(256).optional(),
      margins: z.array(z.number().min(0).max(16384)).length(4).optional(),
      gutter: z.number().min(0).max(16384).optional(),
      replace: flag,
    }),
  ]
}
