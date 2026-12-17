// One pair of incremental hashers per sequential migration job. Avoid
// buffering full PSBs for Web Crypto, including on browsers without WASM.
import { createCRC32, createSHA256 } from 'hash-wasm'

export async function archiveHash() {
  try {
    const [hash, crc] = await Promise.all([createSHA256(), createCRC32()])
    return () => {
      hash.init()
      crc.init()
      return {
        update(data) {
          hash.update(data)
          crc.update(data)
        },
        checksum: () => Number.parseInt(crc.digest('hex'), 16),
        digest: () => hash.digest('binary'),
      }
    }
  } catch {
    // Core uses the existing JavaScript SHA-256 and CRC32 fallback.
    return undefined
  }
}
