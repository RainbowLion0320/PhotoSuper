import '../cli/engine.js'
import { mkdirSync, copyFileSync, readFileSync, writeFileSync, constants } from 'node:fs'
import { join } from 'node:path'
import { openDocument, applyOperation, saveDocument } from '../core/document.js'
import { verifySaved } from '../core/audit.js'

const [, , base, desktop] = process.argv
if (!base) throw Error('Pass the Photoshop test directory and optionally the Windows smoke directory.')
const native = openDocument(readFileSync(join(base, 'control/before.psd')))
const layer = native.layers.find((l) => l.text)
if (layer?.text.text !== 'Paris 汉字 2026' || !native.textDocument) throw Error('Incorrect native test file')
applyOperation(native, { op: 'mapFonts', mapping: [{ from: 'MicrosoftYaHei', to: 'SimSun', glyphs: '汉' }] })
applyOperation(native, { op: 'editText', id: layer.id, text: layer.text.text + 'B' })
const bytes = saveDocument(native)
verifySaved(native, bytes)
const dir = join(base, 'input')
mkdirSync(dir)
writeFileSync(join(dir, 'glyph-native.psd'), bytes, { flag: 'wx' })
function fixture(from, name, root = 'output/playwright') {
  copyFileSync(join(root, from), join(dir, name), constants.COPYFILE_EXCL)
}
fixture('font-remap.psd', 'core.psd')
fixture('font-remap.psb', 'large.psb')
fixture('font-browser.psd', 'browser.psd')
fixture('glyph-change.psd', 'glyph-core.psd')
fixture('glyph-browser.psd', 'glyph-browser.psd')
if (desktop) {
  fixture('字体替换.psd', 'desktop.psd', desktop)
  fixture('修补缺字.psd', 'glyph-desktop.psd', desktop)
}
