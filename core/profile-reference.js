import { check } from './surface.js'
import { view } from './resources.js'
import { iccFile, maxProfileSize } from './color-profile.js'
import { photoshopPath, photoshopInputs } from './project-path.js'
import { colorSettings, isColorSettings, maxSettingsSize, settingsProfile } from './color-settings.js'

export const profileInputs = ['.icc', '.icm', '.csf', ...photoshopInputs]

// Read the embedded profile without decoding a preview, a linked asset or
// even the layer records of the user's reference file. Both Blob slices
// and the CLI's pinned source handle use exactly the same range checks.
export async function referenceProfile(source) {
  const { size, read } = source
  check(Number.isSafeInteger(size) && size >= 34, '色彩参照文档不完整')
  let start = -1,
    block = null
  async function part(pos, bytes, end = size) {
    check(pos >= 0 && pos <= end - bytes && end <= size, '色彩参照文档的资源记录越界')
    if (!block || pos < start || pos + bytes > start + block.length) {
      const length = Math.min(end - pos, Math.max(bytes, 8192))
      block = await read(pos, length)
      check(block?.length === length, '读取参照文档时文件发生变化')
      start = pos
    }
    return block.subarray(pos - start, pos - start + bytes)
  }
  const head = view(await part(0, 30, 30))
  check(head.getUint32(0) === 0x38425053 && [1, 2].includes(head.getUint16(4)), '请选择 PSD 或 PSB 文档')
  const expected = { 1: 'Grayscale', 2: 'RGB', 3: 'RGB', 4: 'CMYK', 8: 'Grayscale', 9: 'Lab' }[
    head.getUint16(24)
  ]
  const offset = 30 + head.getUint32(26)
  const end = offset + 4 + view(await part(offset, 4, offset + 4)).getUint32(0)
  check(end <= size, '色彩参照文档的图像资源区不完整')
  let target,
    disabled,
    count = 0
  for (let pos = offset + 4; pos < end; ) {
    check(++count <= 65536, '色彩参照文档的资源记录数量异常')
    const tag = await part(pos, 7, end)
    const at = pos + 6 + Math.ceil((tag[6] + 1) / 2) * 2
    const length = view(await part(at, 4, end)).getUint32(0)
    const data = at + 4
    pos = data + length + (length % 2)
    check(pos <= end, '色彩参照文档的资源内容不完整')
    if (view(tag).getUint32(0) !== 0x3842494d) continue
    const id = view(tag).getUint16(4)
    if (id === 1039) {
      check(!target, '参照文档包含重复的 ICC 配置')
      check(length >= 132 && length <= maxProfileSize, '参照文档的 ICC 配置大小异常')
      target = { data, length }
    } else if (id === 1041) {
      check(disabled === undefined, '参照文档包含重复的色彩管理标志')
      disabled = length > 0 && !!(await part(data, 1, end))[0]
    }
  }
  check(target && !disabled, disabled ? '参照文档已标为不进行色彩管理' : '参照文档没有嵌入 ICC 配置')
  const profile = iccFile(await part(target.data, target.length, end))
  check(profile.mode === expected, '参照文档的 ICC 与颜色模式不匹配')
  return profile
}

export async function profileChoices(item) {
  if (!isColorSettings(item.name)) return { custom: await profileFromFile(item) }
  check(item.size <= maxSettingsSize, 'CSF 颜色设置超过 68 MiB')
  return colorSettings(new Uint8Array(await item.arrayBuffer()))
}

export async function profileFromFile(item, space) {
  if (isColorSettings(item.name)) return settingsProfile(await profileChoices(item), space)
  if (photoshopPath(item.name))
    return referenceProfile({
      size: item.size,
      read: async (pos, n) => new Uint8Array(await item.slice(pos, pos + n).arrayBuffer()),
    })
  check(item.size <= maxProfileSize, 'ICC 或 ICM 文件超过 16 MiB')
  return iccFile(new Uint8Array(await item.arrayBuffer()))
}
