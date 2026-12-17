// Minimal AsCs directory for testing. No third-party profiles are bundled.
export function settingsFixture(entries) {
  const records = Object.entries(entries)
  const first = 132 + 12 * records.length
  const size = records.reduce((prev, [, v]) => prev + 8 + Math.ceil((v?.length ?? 0) / 4) * 4, first)
  const b = Buffer.alloc(size)
  b.writeUInt32BE(size, 0)
  b.writeUInt16BE(2, 8)
  b.write('AsCs', 36, 'ascii')
  b.writeUInt32BE(records.length, 128)
  let at = first
  for (const [i, [key, data]] of records.entries()) {
    const pos = 132 + i * 12
    b.write(key, pos, 4, 'ascii')
    b.writeUInt32BE(at, pos + 4)
    b.writeUInt32BE(8 + (data?.length ?? 0), pos + 8)
    b.write('prof', at, 'ascii')
    if (data) b.set(data, at + 8)
    at += 8 + Math.ceil((data?.length ?? 0) / 4) * 4
  }
  return b
}
