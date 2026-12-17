import { check } from './surface.js'
import { iccFile, maxProfileSize, profileTags } from './color-profile.js'
import { view } from './resources.js'

// Color Settings Files use an ICC-like directory. Only read embedded
// working profiles. The other tags describe host policies, not profiles.
const keys = { RGB: 'wRGB', CMYK: 'wCMY', Grayscale: 'wGry', Spot: 'wSpt' }
export const settingSpaces = Object.keys(keys)
export const maxSettingsSize = maxProfileSize * 4 + 4 * 1024 * 1024
export const isColorSettings = (file) => /\.csf$/i.test(file)

export function colorSettings(data) {
  check(
    data instanceof Uint8Array && data.length >= 144 && data.length <= maxSettingsSize,
    'CSF 颜色设置不完整或超过 68 MiB',
  )
  const v = view(data)
  check(v.getUint32(0) === data.length && v.getUint32(36) === 0x41734373, 'CSF 颜色设置文件头或大小不正确')
  const tags = profileTags(data)
  const sections = [...tags.values()].sort((a, b) => a.byteOffset - b.byteOffset)
  for (let i = 1; i < sections.length; i++) {
    const a = sections[i - 1],
      b = sections[i]
    check(
      a.byteOffset + a.length <= b.byteOffset || (a.byteOffset === b.byteOffset && a.length === b.length),
      'CSF 颜色设置记录重叠',
    )
  }
  const profiles = {}
  for (const [space, key] of Object.entries(keys)) {
    const part = tags.get(key)
    if (!part) continue
    const tag = view(part)
    check(tag.getUint32(0) === 0x70726f66 && tag.getUint32(4) === 0, 'CSF 工作空间记录无效 · ' + space)
    // A monitor-dependent space may have an empty prof record.
    if (part.length === 8) continue
    check(
      part.length >= 140 && part.length <= 8 + maxProfileSize && tag.getUint32(8) === part.length - 8,
      'CSF 工作空间的 ICC 大小不正确 · ' + space,
    )
    const p = iccFile(part.subarray(8))
    check(p.mode === (space === 'Spot' ? 'Grayscale' : space), 'CSF 工作空间与 ICC 颜色模式不符 · ' + space)
    profiles[space] = p
  }
  check(Object.keys(profiles).length, 'CSF 没有可用的嵌入工作空间')
  return profiles
}
export function settingsProfile(profiles, space) {
  check(settingSpaces.includes(space), '请指定 CSF 中的工作空间 · RGB、CMYK、Grayscale 或 Spot')
  check(Object.hasOwn(profiles, space), 'CSF 没有嵌入该工作空间 · ' + space)
  return profiles[space]
}
