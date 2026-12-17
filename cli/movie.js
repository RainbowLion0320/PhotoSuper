import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { fail } from './files.js'
import { moviePlan, soundtrack, audioClips } from '../core/movie.js'

// No shell or source path is handed to the encoder. The private, seekable
// output lets the muxer trim AAC priming samples and finish the movie index.
const formats = { '.mp3': 'mp3', '.wav': 'wav', '.aiff': 'aiff', '.aif': 'aiff' }
const digits = (v) => Number(v).toFixed(7)
function audioOptions(list, kind, mp4) {
  const filters = []
  if (list.length > 1)
    filters.push('[1:a:0]asplit=' + list.length + list.map((_, i) => '[s' + i + ']').join(''))
  list.forEach((c, i) => {
    const source = list.length === 1 ? '1:a:0' : 's' + i
    filters.push(
      `[${source}]aresample=48000,atrim=start=${digits(c.offset)}:duration=${digits(c.duration)},asetpts=PTS-STARTPTS,volume=${digits(c.level)},adelay=${Math.round(c.delay * 48000)}S:all=1[c${i}]`,
    )
  })
  const inputs = list.map((_, i) => '[c' + i + ']').join('')
  filters.push(
    inputs + (list.length > 1 ? 'amix=inputs=' + list.length + ':normalize=0,' : '') + 'apad[mixed]',
  )
  return [
    '-protocol_whitelist',
    'pipe',
    '-f',
    kind,
    '-i',
    'pipe:3',
    '-filter_complex',
    filters.join(';'),
    '-map',
    '0:v:0',
    '-map',
    '[mixed]',
    '-c:a',
    mp4 ? 'aac' : 'libopus',
    '-b:a',
    '160k',
    '-ac',
    '2',
    '-ar',
    '48000',
  ]
}
export async function encodeMovie(d, options, format, workspace) {
  if (!['mp4', 'webm'].includes(format)) fail('INVALID_FORMAT', 'Invalid video format.')
  const dir = mkdtempSync(join(tmpdir(), 'photosuper-render-'))
  try {
    return await mux(d, options, format, workspace, join(dir, 'movie.' + format))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
async function mux(d, options, format, workspace, target) {
  const r = moviePlan(d, options)
  const { width, height, fps, count, duration } = r,
    mp4 = format === 'mp4'
  const list = options.audio ? soundtrack(d, r, basename(options.audio)) : []
  if (list.length > 128) fail('TOO_LARGE', 'Too many matching audio clips.')
  const bytes = options.audio ? workspace.read(options.audio, Object.keys(formats), 256 * 1024 * 1024) : null
  const sound = list.length > 0
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-protocol_whitelist',
    'pipe',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    width + 'x' + height,
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
    ...(sound ? audioOptions(list, formats[extname(options.audio).toLowerCase()], mp4) : ['-an']),
    '-t',
    digits(duration),
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '3',
    '-map_metadata',
    '-1',
    ...(mp4
      ? [
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '17',
          '-bf',
          '0',
          '-movflags',
          'faststart',
          '-f',
          'mp4',
        ]
      : [
          '-c:v',
          'libvpx-vp9',
          '-crf',
          '25',
          '-b:v',
          '0',
          '-deadline',
          'good',
          '-cpu-used',
          '4',
          '-row-mt',
          '1',
          '-f',
          'webm',
        ]),
    '-fs',
    '539000000',
    '-n',
    target,
  ]
  const child = spawn('ffmpeg', args, {
    stdio: ['pipe', 'ignore', 'pipe', ...(sound ? ['pipe'] : [])],
    windowsHide: true,
  })
  let error = '',
    procError
  const done = new Promise((resolve) => {
    child.on('error', (e) => {
      procError = e
    })
    child.once('close', resolve)
  })
  child.stderr.on('data', (c) => {
    if (error.length < 2048) error += String(c).slice(0, 2048)
  })
  child.stdin.on('error', () => {})
  if (sound) {
    child.stdio[3].on('error', () => {})
    child.stdio[3].end(bytes)
  }
  let feedError
  try {
    for (let i = 0; i < count; i++) {
      if (child.stdin.destroyed || child.exitCode != null) break
      const data = r.frame(i).getContext('2d').getImageData(0, 0, width, height).data
      if (!child.stdin.write(Buffer.from(data.buffer, data.byteOffset, data.byteLength)))
        await once(child.stdin, 'drain')
    }
    child.stdin.end()
  } catch (e) {
    feedError = e
    if (e.code !== 'EPIPE') child.kill('SIGKILL')
  }
  const code = await done
  if (procError)
    fail(
      'VIDEO_ENCODER_UNAVAILABLE',
      'Install FFmpeg with H.264/VP9 support to render movies. ' + procError.message,
    )
  const size = statSync(target, { throwIfNoEntry: false })?.size
  if (size > 512 * 1024 * 1024) fail('TOO_LARGE', 'Video output exceeds 512 MiB.')
  if (feedError && feedError.code !== 'EPIPE') throw feedError
  if (code !== 0 || !size || feedError)
    fail('VIDEO_ENCODING_FAILED', error.trim() || 'Could not encode video.')
  return {
    bytes: readFileSync(target),
    width,
    height,
    fps,
    format,
    frames: count,
    duration,
    audioClips: list.length,
    unlinkedAudio: audioClips(d, r).filter((c) => !list.some((t) => t.clipId === c.clipId)).length,
  }
}
