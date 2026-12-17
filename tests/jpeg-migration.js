// Two-pass fixture. Run the JSX between passes and one more time after editing.
import { mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { inkCard } from './ink-fixture.js'
import { pressCard } from './jpeg-fixture.js'
import { applyOperation as edit, saveDocument, openDocument, imageDocument } from '../core/document.js'
import { jpegCanvas } from '../core/jpeg-input.js'
import { jpegOutput } from '../core/jpeg-output.js'
import { attachRasterInfo } from '../core/info-raster.js'
import { checkedPdf } from '../core/pdf-write.js'
import { checkedEps } from '../core/eps-write.js'
import { scanPSD } from '../core/preserve.js'
import { originalPlane } from '../core/channels.js'

const root = process.argv[2]
const path = (folder, name = '') => join(root, folder, name)
const read = (folder, name) => new Uint8Array(readFileSync(path(folder, name)))
const write = (folder, name, bytes) => writeFileSync(path(folder, name), bytes, { flag: 'wx' })
const modes = ['gray', 'rgb', 'cmyk', 'lab', 'bitmap']
const open = (bytes, name) =>
  name.endsWith('.jpg')
    ? attachRasterInfo(imageDocument(jpegCanvas(bytes), name), bytes)
    : openDocument(bytes)

function seed() {
  mkdirSync(root, { recursive: true })
  mkdirSync(path('seed'))
  const d = pressCard()
  delete d.profile
  delete d.profileChanged
  write('seed', 'cmyk.psd', saveDocument(d))
  write('seed', 'lab.psd', saveDocument(inkCard('Lab', 8, false, 147, 97)))
  for (const [name, file] of [
    ['rgb', 'type'],
    ['gray', 'gray'],
    ['bitmap', 'print-bitmap'],
  ])
    write('seed', name + '.psd', readFileSync('validation/photoshop/cases/' + file + '.psd'))
}
const samples = (bytes, i) => originalPlane(bytes, scanPSD(bytes), i)

function processFiles() {
  mkdirSync(path('verified'))
  mkdirSync(path('edited'))
  const authored = readdirSync(path('authored')).filter((n) => /\.(eps|jpg)$/.test(n))
  assert.equal(authored.length, 13)
  for (const file of authored) {
    const doc = open(read('authored', file), file)
    write('verified', file.slice(0, -4) + '-read.psd', saveDocument(doc))
  }
  function check(name, bytes) {
    write('edited', name, bytes)
    write('verified', name.slice(0, -4) + '.psd', saveDocument(open(bytes, name)))
  }
  for (const key of modes) {
    const photo = !['lab', 'bitmap'].includes(key)
    const d = photo
      ? open(read('authored', key + '-base.jpg'), key + '.jpg')
      : openDocument(read('seed', key + '.psd'))
    if (photo) {
      const channel = key === 'cmyk' ? 3 : 0
      const layer = d.layers[0].id
      edit(d, { op: 'select', kind: 'rectangle', x: 8, y: 12, width: 16, height: 20 })
      edit(d, { op: 'component', action: 'invert', index: channel, id: layer })
      edit(d, { op: 'select', kind: 'none' })
      const original = read('verified', key + '-base-read.psd')
      const changed = saveDocument(d)
      for (let c = 0; c < (key === 'cmyk' ? 4 : key === 'gray' ? 1 : 3); c++) {
        const a = samples(original, c),
          b = samples(changed, c)
        assert.ok(
          a.every((v, i) => {
            const x = i % d.width,
              y = Math.floor(i / d.width)
            return b[i] === (v ^ (c === channel && x >= 8 && x < 24 && y >= 12 && y < 32 ? 255 : 0))
          }),
        )
      }
      check(key + '-source.psd', changed)
      for (const variant of ['base', 'progressive', 'scaled']) {
        const scaled = variant === 'scaled'
        const output = jpegOutput(d, {
          width: d.width / (scaled ? 2 : 1),
          height: d.height / (scaled ? 2 : 1),
          colorSpace: 'document',
          quality: 98,
          progressive: variant !== 'base',
          paths: true,
          metadata: 'all',
        })
        check(key + '-' + variant + '.jpg', output.bytes)
      }
      check(key + '-page.pdf', checkedPdf(d, { compression: 'jpeg', quality: 98 }).bytes)
      check(key + '-photo.eps', checkedEps(d, { encoding: 'jpeg', quality: 98 }).bytes)
    }
    for (const encoding of ['binary', 'hex', 'ascii85'])
      check(key + '-' + encoding + '.eps', checkedEps(d, { encoding }).bytes)
  }
  assert.equal(readdirSync(path('edited')).length, 33)
}
if (existsSync(path('authored'))) processFiles()
else seed()
