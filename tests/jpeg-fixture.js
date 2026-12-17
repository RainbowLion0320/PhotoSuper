import { mkdirSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { inkCard } from './ink-fixture.js'
import { applyOperation as edit } from '../core/document.js'
import { profileOf } from '../core/color-profile.js'
import { jpegOutput } from '../core/jpeg-output.js'
import { concatBytes as join } from '../core/channel-bytes.js'
import { be16, be32, signature } from '../core/resources.js'

export function pressCard(depth = 8, width = 288, height = 168) {
  const doc = inkCard('CMYK', depth, false, width, height)
  doc.resolution = 300
  doc.profile = profileOf('cmyk-view')
  doc.profileChanged = true
  edit(doc, { op: 'path', action: 'work', kind: 'ellipse', x: 16, y: 12, width: 110, height: 84 })
  edit(doc, { op: 'path', action: 'save', name: '裁切' })
  edit(doc, {
    op: 'path',
    action: 'save',
    kind: 'rectangle',
    x: 24,
    y: 13,
    width: 95,
    height: 41,
    name: '产品',
  })
  edit(doc, { op: 'path', action: 'clip', index: 0, flatness: 0.75 })
  edit(doc, { op: 'metadata', fields: { title: '产品图 · 四色', authors: ['Press QA'] } })
  return doc
}
export function orientation(bytes, n) {
  const entry = join([
    signature('Exif\0\0MM'),
    be16(42),
    be32(8),
    be16(1),
    be16(274),
    be16(3),
    be32(1),
    be16(n),
    be16(0),
    be32(0),
  ])
  return join([bytes.subarray(0, 2), be16(0xffe1), be16(entry.length + 2), entry, bytes.subarray(2)])
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = 'output/playwright'
  mkdirSync(out, { recursive: true })
  const { bytes } = jpegOutput(pressCard(), {
    colorSpace: 'document',
    quality: 98,
    progressive: true,
    paths: true,
    metadata: 'all',
  })
  writeFileSync(out + '/jpeg-print.jpg', bytes)
  writeFileSync(out + '/jpeg-orient.jpg', orientation(bytes, 6))
}
