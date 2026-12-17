import { join } from 'node:path'

// Use installed printing profiles without redistributing them with the kit.
export const localCMYK = process.env.PHOTOSUPER_CMYK_PROFILE || (process.platform === 'win32'
  ? join(process.env.SystemRoot || 'C:\\Windows', 'System32/spool/drivers/color/RSWOP.icm')
  : '/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc')
