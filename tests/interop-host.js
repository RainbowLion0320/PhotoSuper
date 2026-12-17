// This is a deterministic test double for ExtendScript control flow only.
// Its PSD encoder is PhotoSuper. No result from this harness is Adobe evidence.
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { basename, dirname, join } from 'node:path'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import '../cli/engine.js'
import {
  openDocument,
  saveDocument,
  createDocument,
  applyOperation as act,
  locate,
  renderDocument,
} from '../core/document.js'
import { fileInfo } from '../core/file-info.js'
import { checkedPdf } from '../core/pdf-write.js'
import { saveTiff } from '../core/tiff-write.js'
import { verifySaved } from '../core/audit.js'
import { stackClasses } from '../core/atn-dictionary.js'
import { userMask } from '../core/user-mask.js'
import { typeOptions } from '../core/text-style.js'
import { evidence, parseManifest } from '../core/interop.js'

const dir = 'validation/photoshop'
export const script = readFileSync(join(dir, 'Run.jsx'), 'utf8')
export function suiteFiles() {
  const data = { 'suite.tsv': readFileSync(join(dir, 'suite.tsv')) }
  for (const f of parseManifest(data['suite.tsv'].toString()).entries) {
    const path = 'cases/' + f.file
    data[path] = readFileSync(join(dir, path))
  }
  return data
}
export function runHost(inputs = suiteFiles(), { reuse, failSave, noDescriptor, previewMismatch } = {}) {
  const files = new Map(Object.entries(inputs).map(([k, v]) => ['/mock/' + k, Buffer.from(v)]))
  const dirs = new Set(['/mock', '/mock/cases'])
  const calls = { closed: 0, opened: 0, alerts: [], protected: false }
  class Entry {
    constructor(path) {
      this.fsName = this.fullName = path
      this.name = basename(path)
      this.alias = false
    }
    get parent() {
      return new Folder(dirname(this.fullName))
    }
  }
  class File extends Entry {
    get exists() {
      return files.has(this.fullName)
    }
    get bytes() {
      return files.get(this.fullName)
    }
    get length() {
      return this.bytes?.length || 0
    }
    get eof() {
      return this.pos >= this.length
    }
    copy(p) {
      assert.ok(!files.has(p) && p.startsWith('/mock/output/'))
      files.set(p, this.bytes.slice())
      return true
    }
    open(mode) {
      this.pos = 0
      this.mode = mode
      return mode === 'w' ? !this.exists : this.exists
    }
    read(count = this.length) {
      assert.equal(this.mode, 'r')
      const start = this.pos
      this.pos += count
      return this.bytes.subarray(start, this.pos).toString(this.encoding === 'BINARY' ? 'latin1' : 'utf8')
    }
    write(data) {
      assert.equal(this.mode, 'w')
      this.put(Buffer.from(data))
      return true
    }
    put(data) {
      assert.ok(this.fullName.startsWith('/mock/output/'))
      assert.ok(!this.exists)
      files.set(this.fullName, Buffer.from(data))
    }
    close() {}
  }
  class Folder extends Entry {
    static fs = 'Simulated'
    get exists() {
      return dirs.has(this.fullName)
    }
    create() {
      assert.ok(!this.exists)
      dirs.add(this.fullName)
      return true
    }
  }
  function UnitValue(n) {
    this.as = () => n
  }
  class SolidColor {
    rgb = {}
  }
  class ActionReference {
    putEnumerated(layer, key, id) {
      assert.deepEqual([layer, key, id], ['Lyr ', 'Ordn', 'Trgt'])
    }
    putIdentifier(_, id) {
      this.id = id
    }
  }
  class ActionDescriptor {
    putClass(k, v) {
      this[k] = v
    }
    putReference(k, v) {
      this[k] = v
    }
    putString(k, v) {
      this[k] = v
    }
    putPath(_, value) {
      this.path = value
    }
    putObject() {}
    putBoolean() {}
  }
  class PNGSaveOptions {}
  class PDFSaveOptions {}
  class TiffSaveOptions {}
  class PhotoshopSaveOptions {}
  const reserved = {
    id: 1,
    close() {
      calls.protected = true
      throw Error('untouched document must never be closed')
    },
  }
  const documents = [reserved]
  let docID = 1
  const app = {
    version: 'SIMULATION ONLY',
    documents,
    activeDocument: reserved,
    open(f) {
      if (f.name === reuse) return reserved
      return mount(openDocument(f.bytes))
    },
  }
  documents.add = (width, height, resolution, name) => {
    const host = mount(createDocument(width.as(), height.as()))
    host.stackProbe = name === 'PhotoSuper Stack Measurements'
    return host
  }
  function mount(doc) {
    const e = evidence(doc)
    function layer(l) {
      const id = l.id
      const current = () => locate(doc, id).l
      return {
        id,
        typename: l.children ? 'LayerSet' : 'ArtLayer',
        get kind() {
          return {
            text: 'TEXT',
            smart: 'SMARTOBJECT',
            pixel: 'NORMAL',
            adjustment: 'CURVES',
            vector: 'SOLIDFILL',
          }[l.type]
        },
        set kind(v) {
          assert.equal(this.kind, v)
        },
        get name() {
          return current().name
        },
        set name(name) {
          act(doc, { op: 'set', id, name })
        },
        get opacity() {
          return current().opacity * 100
        },
        set opacity(v) {
          act(doc, { op: 'set', id, opacity: v / 100 })
        },
        get bounds() {
          return [new UnitValue(current().left)]
        },
        translate(x, y) {
          act(doc, { op: 'move', id, x: current().left + x.as(), y: current().top + y.as() })
        },
        get layers() {
          return (l.children || []).map(layer)
        },
        textItem: {
          get size() {
            return new UnitValue(typeOptions(current().text).size)
          },
          get contents() {
            return current().text.text
          },
          set contents(text) {
            act(doc, { op: 'editText', id, text })
          },
        },
      }
    }
    function checkDoc() {
      assert.equal(app.activeDocument, host)
    }
    const host = {
      id: ++docID,
      model: doc,
      width: new UnitValue(doc.width),
      height: new UnitValue(doc.height),
      get layers() {
        return doc.layers.map(layer)
      },
      activeLayer: layer(doc.layers[0]),
      resolution: doc.resolution || 72,
      countItems: { length: doc.countGroups?.reduce((s, g) => s + g.points.length, 0) || 0 },
      colorSamplers: doc.samplers || [],
      info: { title: fileInfo(doc).fields.title },
      mode: doc.mode === 'Indexed' ? 'INDEXEDCOLOR' : doc.mode,
      rotateCanvas(angle) {
        checkDoc()
        act(doc, { op: 'rotateCanvas', angle })
        this.width = new UnitValue(doc.width)
        this.height = new UnitValue(doc.height)
      },
      bitsPerChannel: { 1: 'ONE', 8: 'EIGHT', 16: 'SIXTEEN', 32: 'THIRTYTWO' }[doc.depth],
      pathItems: doc.savedPaths || [],
      channels: { length: ({ RGB: 3, CMYK: 4, Lab: 3, Multichannel: 0 }[doc.mode] ?? 1) + e.extraChannels },
      layerComps: {
        length: e.comps,
        0: {
          apply() {
            act(doc, { op: 'comp', action: 'apply', index: 0 })
          },
        },
        add() {
          act(doc, { op: 'comp', action: 'add', name: 'Default' })
        },
      },
      selection: {
        select() {},
        deselect() {},
        fill(col) {
          if (host.stackProbe) {
            const color =
              '#' +
              [col.rgb.red, col.rgb.green, col.rgb.blue].map((v) => v.toString(16).padStart(2, '0')).join('')
            act(doc, { op: 'fill', id: host.activeLayer.id, color })
            return
          }
          act(doc, { op: 'fill', id: 1, color: '#dd663c' })
        },
      },
      artLayers: {
        add() {
          if (host.stackProbe) {
            const id = act(doc, { op: 'layer' })
            return (host.activeLayer = layer(locate(doc, id).l))
          }
          const id = act(doc, {
            op: 'text',
            text: 'test',
            x: 43,
            y: 99,
            font: 'ArialMT',
            size: 23,
            color: '#ffffff',
          })
          return layer(locate(doc, id).l)
        },
      },
      saveAs(file, settings, copy) {
        checkDoc()
        assert.ok(copy)
        if (settings instanceof PNGSaveOptions) {
          const image = renderDocument(doc)
          if (previewMismatch === file.name) image.getContext('2d').fillRect(2, 3, 7, 8)
          return file.put(image.toBuffer('image/png'))
        }
        if (failSave === file.name) throw Error('Simulated Photoshop failure')
        if (!doc.psb) assert.ok(settings.layers && settings.spotColors && settings.alphaChannels)
        if (file.name.endsWith('.pdf')) {
          assert.ok(
            settings instanceof PDFSaveOptions &&
              settings.preserveEditing &&
              !settings.convertToEightBit &&
              !settings.view,
          )
          return file.put(checkedPdf(doc).bytes)
        }
        if (file.name.endsWith('.tif')) {
          assert.ok(
            settings instanceof TiffSaveOptions &&
              settings.transparency &&
              settings.interleaveChannels &&
              settings.byteOrder === 'IBM',
          )
          return file.put(saveTiff(doc, { byteOrder: 'little', compression: 'none' }))
        }
        const bytes = saveDocument(doc)
        verifySaved(doc, bytes)
        file.put(bytes)
      },
      close() {
        checkDoc()
        assert.ok(documents.includes(host))
        documents.splice(documents.indexOf(host), 1)
        app.activeDocument = documents.at(-1)
        calls.closed++
      },
    }
    app.activeDocument = host
    documents.push(host)
    calls.opened++
    return host
  }
  function executeActionGet(ref) {
    if (noDescriptor) throw Error('unsupported')
    const l = locate(app.activeDocument.model, ref.id).l
    const flags = {
      hasUserMask: !!userMask(l),
      hasVectorMask: !!l.vectorMask,
      layerEffects: !!l.effects,
      artboardEnabled: !!l.artboard,
    }
    return {
      hasKey: (k) => !!flags[k],
      getObjectValue(k) {
        if (k !== 'textKey' || !l.text) throw Error('unsupported')
        const shape = typeOptions(l.text).shape
        const obj = { getEnumerationValue: () => (shape === 'path' ? 'onACurve' : shape) }
        return { getList: () => ({ getObjectValue: () => obj }) }
      },
      getBoolean: (k) => flags[k],
      getInteger: () => -1,
      getList: () => ({ count: l.placedLayer?.filter?.list?.length || 0 }),
    }
  }
  function executeAction(k, desc) {
    const host = app.activeDocument
    if (host.stackProbe) {
      assert.notEqual(host, reserved)
      const doc = host.model
      if (k === 'selectAllLayers') {
        assert.ok(desc.null instanceof ActionReference)
        host.selected = doc.layers.map((l) => l.id)
        return
      }
      if (k === 'newPlacedLayer') {
        host.target = act(doc, { op: 'convertSmart', ids: host.selected })
        return
      }
      if (k === 'applyImageStackPluginRenderer' || k === 'imageStackConvertSmartObject') {
        const mode = k === 'imageStackConvertSmartObject' ? 'none' : stackClasses[desc.imageStackPlugin]
        assert.ok(mode)
        act(doc, { op: 'stackMode', id: host.target, mode })
        return
      }
    }
    assert.equal(k, 'save')
    assert.ok(app.activeDocument.model.psb)
    app.activeDocument.saveAs(desc.path, desc, true)
  }
  // Only the repository script is run here. Drop-folder data never becomes code.
  vm.runInNewContext(script.replace(/^#target.*\n/, ''), {
    $: { fileName: '/mock/Run.jsx' },
    app,
    File,
    Folder,
    UnitValue,
    SolidColor,
    PNGSaveOptions,
    PhotoshopSaveOptions,
    PDFSaveOptions,
    TiffSaveOptions,
    ByteOrder: { IBM: 'IBM' },
    ActionDescriptor,
    ActionReference,
    executeActionGet,
    executeAction,
    stringIDToTypeID: (s) => s,
    charIDToTypeID: (s) => s,
    alert: (s) => calls.alerts.push(s),
    LayerKind: { TEXT: 'TEXT' },
    NewDocumentMode: { RGB: 'RGB' },
    DocumentFill: { TRANSPARENT: 'transparent' },
    SaveOptions: { DONOTSAVECHANGES: 0 },
    DialogModes: { NO: 0 },
    Extension: { LOWERCASE: 0 },
  })
  assert.equal(documents.length, 1)
  assert.equal(app.activeDocument, reserved)
  assert.equal(calls.protected, false)
  assert.equal(calls.closed, calls.opened)
  const results = {}
  for (const [name, data] of files) {
    if (name.startsWith('/mock/output/run-')) results[name.split('/').slice(4).join('/')] = data
  }
  const report = results['report.json'] ? JSON.parse(results['report.json']) : null
  return { calls, results, report }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { calls, results, report } = runHost(undefined, { previewMismatch: 'layers.png' })
  if (!report) throw Error(calls.alerts.join('\n'))
  console.log(report.completeEdits, report.structureDifferences, report.origin?.error || 'origin OK')
  for (const r of report.rows)
    if (r.error || r.differences.length) console.log(r.file, r.stage, r.error || r.differences)
  const dir = 'output/playwright/interop-mock'
  for (const [path, bytes] of Object.entries(results)) {
    const out = join(dir, path)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, bytes)
  }
}
