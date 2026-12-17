import test from 'node:test'
import assert from 'node:assert/strict'
import { matchVideoDuration } from '../core/movie-duration.js'

function words(...values) {
  const b = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => b.writeUInt32BE(v, 4 * i))
  return b
}
function atom(name, ...parts) {
  const data = Buffer.concat(parts)
  return Buffer.concat([words(8 + data.length), Buffer.from(name), data])
}

function movie(first, withEdits, corrupt = false) {
  const chunk = atom('mdat', Buffer.from('samples'))
  function track(name, video) {
    const length = video ? 57600 : 57754
    const edits =
      withEdits && !video ? atom('edts', atom('elst', words(0, 1, length, 1024, 65536))) : Buffer.alloc(0)
    const table = video ? atom('stco', words(0, 1, 0)) : atom('co64', words(0, corrupt ? 3 : 1, 0, 0))
    return atom(
      'trak',
      atom('tkhd', words(0, 0, 0, video ? 1 : 2, 0, length)),
      edits,
      atom('mdia', atom('hdlr', words(0, 0), Buffer.from(name)), atom('minf', atom('stbl', table))),
    )
  }
  const moov = atom(
    'moov',
    atom('mvhd', words(0, 0, 0, 57600, 57754)),
    track('vide', true),
    track('soun', false),
  )
  const bytes = Buffer.concat(first ? [moov, chunk] : [chunk, moov])
  bytes.writeUInt32BE(bytes.indexOf('samples'), bytes.indexOf('stco') + 12)
  bytes.writeBigUInt64BE(BigInt(bytes.indexOf('samples')), bytes.indexOf('co64') + 12)
  return bytes
}

test('AAC padding without an edit list inserts one and rebases mixed-width offsets on either side of moov', () => {
  for (const first of [false, true])
    for (const withEdits of [false, true]) {
      const b = movie(first, withEdits)
      const r = Buffer.from(matchVideoDuration(b))
      assert.equal(r.length, b.length + (withEdits ? 0 : 36))
      assert.equal(r.readUInt32BE(r.indexOf('mvhd') + 20), 57600)
      assert.equal(r.readUInt32BE(r.lastIndexOf('tkhd') + 24), 57600)
      assert.equal(r.readUInt32BE(r.indexOf('elst') + 12), 57600)
      assert.equal(r.readUInt32BE(r.indexOf('elst') + 16), withEdits ? 1024 : 0)
      assert.equal(r.readUInt32BE(r.indexOf('stco') + 12), r.indexOf('samples'))
      assert.equal(r.readBigUInt64BE(r.indexOf('co64') + 12), BigInt(r.indexOf('samples')))
      assert.equal(r.readUInt32BE(r.indexOf('moov') - 4), r.length - 15)
      const once = Buffer.from(r)
      assert.deepEqual(matchVideoDuration(r), once)
    }
})
test('unsupported chunk layout is skipped before modifying any bytes', () => {
  const b = movie(true, false, true),
    original = Buffer.from(b)
  assert.deepEqual(matchVideoDuration(b), original)
  assert.deepEqual(b, original)
})
