import { check } from './surface.js'
const decoder = new TextDecoder()
export function headerText(bytes) {
  let offset = 0
  function line() {
    const pos = bytes.indexOf(10, offset)
    check(pos >= 0 && pos < 1024 * 1024 && pos - offset <= 65536, 'HDR 头缺少换行或长度异常')
    const s = decoder.decode(bytes.subarray(offset, pos)).trim()
    offset = pos + 1
    return s
  }
  return { line, position: () => offset }
}
