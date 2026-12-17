import { ascii85 } from './eps-ascii.js'
import { check } from './surface.js'
import { concatBytes as join } from './channel-bytes.js'
import { signature as ascii } from './resources.js'
import { hexLines, binaryEps, maxEps } from './eps-bytes.js'
import { fields, assembleTiff } from './tiff-ifd.js'
import { encodeJpeg } from './jpeg-codec.js'

const decimal = (n) => Number(n.toFixed(6)).toString()
const empty = new Uint8Array()
const lab = `[/CIEBasedABC <<
 /WhitePoint [0.9642 1 0.8249]
 /RangeABC [0 100 -128 127 -128 127]
 /DecodeABC [{16 add 116 div} bind {500 div} bind {200 div} bind]
 /MatrixABC [1 1 1 1 0 0 0 0 -1]
 /RangeLMN [-0.2 1.3 0 1 -0.65 1.65]
 /DecodeLMN [
 {dup 6 29 div ge {dup dup mul mul} {4 29 div sub 108 841 div mul} ifelse 0.9642 mul} bind
 {dup 6 29 div ge {dup dup mul mul} {4 29 div sub 108 841 div mul} ifelse} bind
 {dup 6 29 div ge {dup dup mul mul} {4 29 div sub 108 841 div mul} ifelse 0.8249 mul} bind
 ]
>>]`
const spaces = { 0: '/DeviceGray', 1: '/DeviceGray', 3: '/DeviceRGB', 4: '/DeviceCMYK', 9: lab }
const decoded = { 0: '0 1', 1: '0 1', 3: '0 1 0 1 0 1', 4: '0 1 0 1 0 1 0 1', 9: '0 100 -128 127 -128 127' }
const length = (pieces) => pieces.reduce((n, p) => n + p.length, 0)
function rows(planes, width, height) {
  if (planes.length === 1) return planes[0]
  const data = new Uint8Array(width * height * planes.length)
  for (let y = 0, k = 0; y < height; y++)
    for (const plane of planes) {
      data.set(plane.subarray(y * width, (y + 1) * width), k)
      k += width
    }
  return data
}
function interleave(planes) {
  if (planes.length === 1) return planes[0]
  const size = planes[0].length
  const out = new Uint8Array(size * planes.length)
  for (let i = 0, k = 0; i < size; i++)
    for (const plane of planes) out[k++] = plane[i]
  return out
}
function epsi({ width, height, data }) {
  const gray = new Uint8Array(width * height)
  for (let i = 0, p = 0; i < gray.length; i++, p += 3)
    gray[i] = 255 - Math.round(data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114)
  return join([
    ascii(`%%BeginPreview: ${width} ${height} 8 ${Math.ceil(gray.length / 32)}\n`),
    hexLines(gray, true, 32),
    ascii('%%EndPreview\n'),
  ])
}
function tiff({ width, height, data }) {
  const dir = fields(true),
    { ints, ratio } = dir
  ints(256, width, true)
  ints(257, height, true)
  ints(258, [8, 8, 8])
  ints(259, 1)
  ints(262, 2)
  ints(274, 1)
  ints(277, 3)
  ints(278, height, true)
  ints(284, 1)
  ints(296, 2)
  ratio(282, 72)
  ratio(283, 72)
  dir.segments = [data]
  return assembleTiff([dir], true)
}
export function epsBody(
  { width, height, mode, planes, ppi, profile, resources, clip, thumbnail },
  { encoding, preview, quality },
) {
  const depth = mode === 0 ? 1 : 8,
    isHex = encoding === 'hex',
    isJpeg = encoding === 'jpeg'
  const colors = mode === 4 ? 'Cyan Magenta Yellow Black' : mode === 0 || mode === 1 ? 'Black' : null
  const w = (72 * width) / ppi,
    h = (72 * height) / ppi
  check(!isJpeg || [1, 3, 4].includes(mode), 'JPEG 压缩仅用于灰度、RGB 或 CMYK EPS')
  check(
    spaces[mode] && width * height * planes.length * (isHex ? 2.04 : 1) <= maxEps,
    'EPS 输出过大，请缩小图像或选择二进制',
  )
  const a85 = encoding === 'ascii85' || isJpeg
  const code = isJpeg
    ? quality >= 90
      ? 6
      : quality >= 65
        ? 5
        : quality >= 35
          ? 4
          : 3
    : isHex
      ? 2
      : a85
        ? 7
        : 1
  const channelBytes = Math.ceil((width * depth) / 8),
    planar = !isJpeg && planes.length > 1
  // Photoshop reads direct ink for CMYK and 0 = black for bitmaps even
  // with a reversed Decode array. Keep the Photoshop source planes intact.
  if (mode === 4 || mode === 0)
    planes = planes.map((p) => {
      const inverse = new Uint8Array(p.length)
      for (let i = 0; i < p.length; i++) inverse[i] = 255 - p[i]
      return inverse
    })
  const samples = isJpeg
    ? encodeJpeg({ data: interleave(planes), width, height, channels: planes.length }, { quality })
    : rows(planes, width, height)
  const packed = isHex ? hexLines(samples) : a85 ? ascii85(samples) : samples
  const reader = planar
    ? `/MultipleDataSources true /DataSource [${planes.map((_, i) => `{psSource c${i} readstring pop} bind`).join(' ')}]`
    : '/DataSource psSource'
  const buffers = planar ? planes.map((_, i) => `/c${i} ${channelBytes} string def`).join('\n') : ''
  const begin = ascii('beginimage\n'),
    finish = ascii(isHex ? '>\n' : '\n')
  const dataSize = begin.length + packed.length + finish.length
  const first = ascii(`%!PS-Adobe-3.0 EPSF-3.0
%%Creator: PhotoSuper
%%BoundingBox: 0 0 ${Math.ceil(w)} ${Math.ceil(h)}
%%HiResBoundingBox: 0 0 ${decimal(w)} ${decimal(h)}
%%LanguageLevel: 2
%%DocumentData: ${isHex || a85 ? 'Clean7Bit' : 'Binary'}
${colors ? '%%DocumentProcessColors: ' + colors + '\n' : ''}`)
  const sections = [
    ascii(`%%EndComments
%ImageData: ${width} ${height} ${depth} ${mode === 9 ? 2 : mode || 1} 0 ${isJpeg ? 1 : channelBytes} ${code} "beginimage"
`),
  ]
  if (thumbnail && preview === 'epsi') sections.push(epsi(thumbnail))
  if (resources?.length)
    sections.push(
      ascii('%BeginPhotoshop: ' + resources.length + '\n'),
      hexLines(resources, true, 32),
      ascii('%EndPhotoshop\n'),
    )
  if (profile?.length)
    sections.push(
      ascii('%%BeginICCProfile: (Photoshop Profile) -1 Hex\n'),
      hexLines(profile, true, 32),
      ascii('%%EndICCProfile\n'),
    )
  sections.push(
    ascii(`%%BeginProlog
save 10 dict begin
/beginimage {
  ${buffers}
  /psSource currentfile${isHex ? ' /ASCIIHexDecode filter' : a85 ? ' /ASCII85Decode filter' : ''}${isJpeg ? ' /DCTDecode filter' : ''} def
  << /ImageType 1 /Width ${width} /Height ${height}
  /BitsPerComponent ${depth}
  /ImageMatrix [${width} 0 0 -${height} 0 ${height}]
  /Decode [${decoded[mode]}]
  ${reader}
  >> image
  ${isHex || a85 ? 'psSource flushfile' : ''}
} bind def
%%EndProlog
gsave
${decimal(w)} ${decimal(h)} scale
${clip || ''}${spaces[mode]} setcolorspace
%%BeginData: ${dataSize} ${isHex ? 'Hex' : a85 ? 'ASCII' : 'Binary'} Bytes
`),
    begin,
    packed,
    finish,
    ascii('%%EndData\ngrestore\nend restore\nshowpage\n%%Trailer\n%%EOF\n'),
  )
  const tif = thumbnail && preview === 'tiff' ? tiff(thumbnail) : null
  const initial = tif ? 30 : 0,
    bodyLength = first.length + length(sections)
  check(bodyLength + initial + (tif?.length || 0) <= maxEps, 'EPS 超过 512 MiB')
  return {
    offset: initial + bodyLength,
    output(comments = empty, attached = []) {
      check(
        initial + bodyLength + comments.length + length(attached) + (tif?.length || 0) <= maxEps,
        'EPS 包括各色版超过 512 MiB',
      )
      const bytes = join([first, comments, ...sections, ...attached])
      return tif ? binaryEps(bytes, tif) : bytes
    },
  }
}
