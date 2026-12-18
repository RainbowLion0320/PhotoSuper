import { filterCatalog, filterTypes, filterGroups } from '../core/filter-catalog.js'
import { build } from 'esbuild'
import { deflateSync } from 'node:zlib'
import { createRequire } from 'node:module'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
// Fail during packaging, before an unusable module can reach the editor.
await WebAssembly.compile(await readFile('assets/color-engine.wasm'))
const jpegCodec = await WebAssembly.compile(await readFile('assets/jpeg-engine.wasm'))
if (WebAssembly.Module.imports(jpegCodec).length) throw Error('JPEG engine must be self-contained')
await WebAssembly.compile(await readFile('assets/tiff-order.wasm'))
await WebAssembly.compile(await readFile('assets/exr-block.wasm'))
await WebAssembly.compile(await readFile('assets/selection-kernels.wasm'))
const craft = await WebAssembly.compile(await readFile('assets/photocraft.wasm'))
if (WebAssembly.Module.imports(craft).length) throw Error('Object detector must be self-contained')
await mkdir('build', { recursive: true })
await writeFile(
  'build/filters.json',
  JSON.stringify(
    filterGroups.map((group) => ({
      group,
      items: filterTypes
        .filter((kind) => filterCatalog[kind].group === group && kind !== 'liquify')
        .map((kind) => ({ title: filterCatalog[kind].label, id: 'fx:' + kind })),
    })),
  ),
)
const cameraCodec = await readFile(createRequire(import.meta.url).resolve('flashraw/wasm/simd-jxl'))
await WebAssembly.compile(cameraCodec)
const worker = (entry, define = {}) =>
  build({
    entryPoints: [entry],
    define,
    bundle: true,
    write: false,
    minify: true,
    target: ['safari16', 'chrome108'],
    format: 'iife',
    platform: 'browser',
    loader: { '.bin': 'binary', '.wasm': 'binary', '.icc': 'binary' },
    legalComments: 'inline',
    mainFields: ['browser', 'main', 'module'],
  })
const jobs = await worker('app/pixel-worker.js')
const segmentWorker = await worker('app/segment-worker.js')
const saveWorker = await worker('app/save-worker.js')
const pdfCodec = await readFile(createRequire(import.meta.url).resolve('@embedpdf/pdfium/pdfium.wasm'))
await WebAssembly.compile(pdfCodec)
const pdfWorker = await worker('app/pdf-worker.js', {
  'import.meta.url': JSON.stringify('file:///pdf-worker.js'),
  __PHOTOSUPER_PDF_WASM__: JSON.stringify(deflateSync(pdfCodec).toString('base64')),
})
const rawWorker = await worker('app/raw-worker.js', {
  'import.meta.url': JSON.stringify('about:blank'),
  __PHOTOSUPER_RAW_WASM__: JSON.stringify(deflateSync(cameraCodec).toString('base64')),
})
const result = await build({
  define: {
    __PHOTOSUPER_PDF_WORKER__: JSON.stringify(pdfWorker.outputFiles[0].text),
    __PHOTOSUPER_RAW_WORKER__: JSON.stringify(rawWorker.outputFiles[0].text),
    __PHOTOSUPER_JOBS__: JSON.stringify(jobs.outputFiles[0].text),
    __PHOTOSUPER_SEGMENT_WORKER__: JSON.stringify(segmentWorker.outputFiles[0].text),
    __PHOTOSUPER_SAVE_WORKER__: JSON.stringify(saveWorker.outputFiles[0].text),
  },
  entryPoints: ['app/main.js'],
  bundle: true,
  write: false,
  minify: true,
  target: ['safari16', 'chrome108'],
  format: 'iife',
  platform: 'browser',
  legalComments: 'inline',
  loader: { '.png': 'dataurl', '.bin': 'binary', '.wasm': 'binary', '.icc': 'binary' },
  mainFields: ['browser', 'main', 'module'],
})
const css = (
  await Promise.all(
    [
      'app/style.css',
      'app/raw.css',
      'app/info.css',
      'app/analysis.css',
      'app/pdf.css',
      'app/style-editor.css',
      'app/tone.css',
      'app/large.css',
      'app/align.css',
      'app/combine.css',
      'app/light.css',
      'app/lut.css',
      'app/hue.css',
      'app/map.css',
      'app/variable.css',
      'app/view-deck.css',
      'app/workspace.css',
      'app/shortcuts.css',
      'app/migration.css',
      'app/smart-layers.css',
      'app/font-map.css',
      'app/project-library.css',
      'app/project-migrate.css',
      'app/recent.css',
      'app/updates.css',
      'app/inpaint.css',
    ].map((name) => readFile(name, 'utf8')),
  )
).join('\n')
const licenses = (await Promise.all(['LICENSE', 'THIRD_PARTY_NOTICES.txt'].map((f) => readFile(f, 'utf8'))))
  .join('\n')
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
// Store static model tensors as inert data, outside the app and worker
// programs. The worker asks for individual models only on a cache miss.
const models = (
  await Promise.all(
    ['face', 'people', 'portrait', 'subject', 'objects'].map(async (key) => {
      const data = await readFile('assets/' + key + '-model.bin')
      return (
        '<script type="application/octet-stream" id="selection-data-' +
        key +
        '">' +
        data.toString('base64') +
        '</script>'
      )
    }),
  )
).join('')
const code = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script')
await writeFile(
  'build/index.html',
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src https://api.github.com/repos/RainbowLion0320/PhotoSuper/releases/latest https://api.openai.com/v1/images/edits; img-src data: blob:; worker-src blob:; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>PhotoSuper</title><style>${css}</style></head><body><main id="editor"></main><pre hidden id="licenses">${licenses}</pre>${models}<script>${code}</script></body></html>`,
)
console.log('Built build/index.html')
