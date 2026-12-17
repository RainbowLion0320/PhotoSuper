import { createHash } from 'node:crypto'
import {
  constants,
  fstatSync,
  closeSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { fail } from '../core/failure.js'
export { fail }

export function describeError(error) {
  return {
    code: error.code ?? 'DOCUMENT_ERROR',
    message: error.message ?? String(error),
  }
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

// CLI calls operate in the user's cwd. MCP calls always get an explicit,
// canonical project directory; no process-wide chdir or ambient home directory.
export class Workspace {
  constructor(root) {
    if (root !== undefined) {
      if (!root) fail('INVALID_ROOT', 'MCP needs a dedicated --root directory.')
      this.root = realpathSync(root)
      if (!statSync(this.root).isDirectory() || this.root === dirname(this.root)) {
        fail('INVALID_ROOT', 'Choose a project directory as --root.')
      }
    }
  }

  check(path) {
    if (this.root) {
      const part = relative(this.root, path)
      if (part === '..' || part.startsWith('..' + sep) || isAbsolute(part)) {
        fail('OUTSIDE_ROOT', 'Use a file inside the MCP project directory.')
      }
    }
    return path
  }

  path(value, extensions) {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
      fail('INVALID_PATH', 'Expected a non-empty file path.')
    }
    const path = this.check(resolve(this.root ?? process.cwd(), value))
    if (!extensions.includes(extname(path).toLowerCase())) {
      fail('INVALID_FORMAT', 'Expected a file ending in ' + extensions.join(', '))
    }
    return path
  }

  info(value, extensions) {
    const path = this.check(realpathSync(this.path(value, extensions)))
    const info = statSync(path)
    if (!info.isFile()) fail('INVALID_PATH', 'Expected a regular file.')
    return { size: info.size, lastModified: Math.trunc(info.mtimeMs) }
  }

  read(value, extensions, maxBytes = 512 * 1024 * 1024) {
    return this.readWithInfo(value, extensions, maxBytes).data
  }

  readWithInfo(value, extensions, maxBytes = 512 * 1024 * 1024) {
    const path = this.check(realpathSync(this.path(value, extensions)))
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = fstatSync(fd)
      if (!info.isFile()) fail('INVALID_PATH', 'Expected a regular file.')
      if (info.size > maxBytes) fail('TOO_LARGE', 'File exceeds ' + maxBytes + ' bytes.')
      const data = readFileSync(fd)
      const after = fstatSync(fd)
      if (after.size !== data.length || info.size !== after.size || info.mtimeMs !== after.mtimeMs)
        fail('SOURCE_CHANGED', 'Source file changed while it was being read.')
      return { data, size: info.size, lastModified: Math.trunc(info.mtimeMs) }
    } finally {
      closeSync(fd)
    }
  }

  // A single pinned handle across seek, preview and write-back. A source
  // replacement or in-place edit must not produce a mixed-version copy.
  async withSource(value, extensions, task) {
    const path = this.check(realpathSync(this.path(value, extensions)))
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const stat = () => fstatSync(fd, { bigint: true })
      const before = stat()
      if (!before.isFile()) fail('INVALID_PATH', 'Expected a regular file.')
      const size = Number(before.size)
      if (!Number.isSafeInteger(size)) fail('TOO_LARGE', 'File is too large to address safely.')
      function unchanged() {
        const after = stat()
        if (
          after.size !== before.size ||
          after.mtimeNs !== before.mtimeNs ||
          after.ctimeNs !== before.ctimeNs
        )
          fail('STALE_INPUT', 'File changed while reading. Open the document again.')
      }
      function read(offset, length) {
        if (
          !Number.isSafeInteger(offset) ||
          offset < 0 ||
          !Number.isSafeInteger(length) ||
          length < 0 ||
          offset > size - length ||
          length > 128 * 1024 * 1024
        )
          fail('INVALID_ARGUMENT', 'Invalid input byte range.')
        const b = Buffer.allocUnsafe(length)
        let p = 0
        while (p < length) {
          const count = readSync(fd, b, p, length - p, offset + p)
          if (!count) fail('STALE_INPUT', 'File ended before the requested byte range.')
          p += count
        }
        return b
      }
      const source = { size, read, unchanged }
      const result = await task(source)
      unchanged()
      return result
    } finally {
      closeSync(fd)
    }
  }

  write(value, extensions, bytes) {
    return this.writeFile(value, extensions, (fd) => {
      writeFileSync(fd, bytes)
      return { bytes: bytes.byteLength, sha256: sha256(bytes) }
    })
  }

  writeParts(value, extensions, source, plan) {
    return this.writeFile(value, extensions, (fd) => {
      const digest = createHash('sha256')
      let bytes = 0
      for (const part of plan.parts) {
        for (let offset = 0; offset < part.length; offset += 4 * 1024 * 1024) {
          const n = Math.min(4 * 1024 * 1024, part.length - offset)
          const chunk =
            part instanceof Uint8Array
              ? part.subarray(offset, offset + n)
              : source.read(part.start + offset, n)
          writeFileSync(fd, chunk)
          bytes += n
          digest.update(chunk)
        }
      }
      if (bytes !== plan.size) fail('WRITE_FAILED', 'Incomplete output stream.')
      source.unchanged()
      return { bytes, sha256: digest.digest('hex') }
    })
  }

  createOutput(value, extensions) {
    const path = this.path(value, extensions)
    const parent = this.check(realpathSync(dirname(path)))
    const target = join(parent, basename(path))
    // O_EXCL also blocks dangling symlinks, case aliases and hard links.
    // ExFAT supports exclusive creation but cannot hard-link a staged output.
    let fd
    try {
      fd = openSync(target, 'wx', 0o600)
    } catch (error) {
      if (error.code === 'EEXIST') fail('OUTPUT_EXISTS', 'Output exists. Choose another file.')
      throw error
    }
    const output = this.root ? relative(this.root, target) : target
    function discard() {
      try {
        const info = fstatSync(fd)
        const current = lstatSync(target)
        if (info.ino === current.ino && info.dev === current.dev) unlinkSync(target)
      } catch {
        /* Keep the original write failure. */
      }
    }
    return { fd, output, discard }
  }

  writeFile(value, extensions, produce) {
    const { fd, output, discard } = this.createOutput(value, extensions)
    try {
      return { output, ...produce(fd) }
    } catch (error) {
      discard()
      throw error
    } finally {
      closeSync(fd)
    }
  }

  async writeChunks(value, extensions, produce) {
    const digest = createHash('sha256')
    let bytes = 0
    const { fd, output, discard } = this.createOutput(value, extensions)
    try {
      const result = await produce((chunk) => {
        writeFileSync(fd, chunk)
        digest.update(chunk)
        bytes += chunk.byteLength
      })
      if (result.bytes !== bytes || fstatSync(fd).size !== bytes)
        fail('WRITE_FAILED', 'Incomplete output stream.')
      return { ...result, output, sha256: digest.digest('hex') }
    } catch (error) {
      discard()
      throw error
    } finally {
      closeSync(fd)
    }
  }
}
