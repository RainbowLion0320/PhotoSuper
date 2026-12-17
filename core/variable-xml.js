// Photoshop's ImageReady resources use XML rather than an ActionDescriptor.
// Never dereference anything named in these records. Unknown syntax is left
// opaque so editing unrelated image data cannot erase unsupported options.
import { SaxesParser } from 'saxes'
import { check } from './surface.js'
import { bindingFor, columns, orderedRows } from './variable-table.js'

const namespace = 'http://ns.adobe.com/Variables/1.0/'
const traits = { visibility: 'visibility', text: 'textcontent', pixel: 'fileref' }
const methods = { fit: 'fit', fill: 'fill', asIs: 'ratio', conform: 'conform' }
const keyOf = (table, v) => Object.keys(table).find((k) => table[k] === v)
const escape = (s) =>
  String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const attr = (s) => escape(s).replaceAll('\t', '&#9;').replaceAll('\n', '&#10;').replaceAll('\r', '&#13;')
const encoder = new TextEncoder()
const message = '变量 XML 的结构或选项暂不可编辑'
const invalid = () => {
  throw Error(message)
}
function tree(bytes) {
  check(bytes?.length && bytes.length <= 12 * 1024 * 1024, '变量记录为空或超过 12 MiB')
  let root,
    count = 0
  const stack = []
  const parser = new SaxesParser({ xmlns: false })
  parser.on('opentag', ({ name, attributes }) => {
    check(++count <= 110000 && stack.length < 6 && Object.keys(attributes).length <= 10, message)
    const n = { name, a: attributes, kids: [], text: '' }
    if (stack.length) stack.at(-1).kids.push(n)
    else root = n
    stack.push(n)
  })
  parser.on('closetag', () => stack.pop())
  const append = (s) => {
    if (stack.length) stack.at(-1).text += s
    else if (s.trim()) invalid()
  }
  parser.on('text', append)
  parser.on('cdata', append)
  for (const event of ['doctype', 'processinginstruction', 'comment', 'error']) parser.on(event, invalid)
  parser.write(new TextDecoder('utf-8', { fatal: true }).decode(bytes)).close()
  check(root && !stack.length, message)
  return root
}
function node(n, name, allowed, children) {
  check(
    n?.name === name &&
      !n.text.trim() &&
      Object.keys(n.a).every((k) => allowed.includes(k)) &&
      (children == null || n.kids.length === children),
    message,
  )
  return n.a
}
export function readBindings(bytes) {
  const root = tree(bytes)
  check(node(root, 'variableSets', ['xmlns'], 1).xmlns === namespace, message)
  const group = root.kids[0],
    { locked, varSetName } = node(group, 'variableSet', ['locked', 'varSetName'], 1)
  check((!locked || locked === 'none') && (!varSetName || varSetName === 'binding1'), message)
  const fields = group.kids[0]
  node(fields, 'variables', [])
  const bindings = fields.kids.map((v) => {
    const a = v.a,
      type = keyOf(traits, a.trait)
    const id = /^id\('([0-9]{1,10})'\)$/.exec(a.docRef)
    const attrs = ['varName', 'trait', 'docRef']
    const entry = { name: a.varName, type, id: Number(id?.[1]) }
    if (type === 'pixel') {
      attrs.push('placementMethod', 'align', 'valign', 'clip')
      const method = keyOf(methods, a.placementMethod)
      check(method && a.align && a.valign && ['true', 'false'].includes(a.clip), message)
      Object.assign(entry, { method, align: a.align, valign: a.valign, clip: a.clip === 'true' })
    }
    node(v, 'variable', attrs, 0)
    return bindingFor(entry)
  })
  columns(bindings)
  return bindings
}
export function readDataSets(bytes, bindings) {
  if (!bytes) return { sets: [], path: '' }
  const root = tree(bytes)
  const { psdPath = '' } = node(root, 'sampleDataSets', ['psdPath'])
  const sets = root.kids.map((row) => {
    const { dataSetName: name } = node(row, 'sampleDataSet', ['dataSetName'])
    const values = Object.create(null)
    for (const v of row.kids) {
      check(!v.kids.length && !Object.keys(v.a).length && !Object.hasOwn(values, v.name), message)
      values[v.name] = v.text
    }
    return { name, values }
  })
  return { sets: orderedRows(bindings, sets), path: psdPath }
}
function encode(text) {
  const b = encoder.encode(text)
  check(b.length <= 12 * 1024 * 1024, '变量记录超过 12 MiB')
  return b
}
export function bindingBytes(bindings) {
  if (!bindings.length) return null
  const lines = [
    '<variableSets xmlns="' + namespace + '">',
    '<variableSet locked="none" varSetName="binding1">',
    '<variables>',
  ]
  for (const b of bindings) {
    const p =
      b.type === 'pixel'
        ? ' placementMethod="' +
          methods[b.method] +
          '" align="' +
          b.align +
          '" valign="' +
          b.valign +
          '" clip="' +
          b.clip +
          '"'
        : ''
    lines.push(
      `<variable varName="${b.name}" trait="${traits[b.type]}"${p} docRef="id('${b.id}')">`,
      '</variable>',
    )
  }
  return encode([...lines, '</variables>', '</variableSet>', '</variableSets>', ''].join('\n'))
}
export function dataSetBytes(sets, path = '') {
  if (!sets.length) return null
  const lines = ['<sampleDataSets psdPath="' + attr(path) + '">']
  for (const row of sets) {
    lines.push('<sampleDataSet dataSetName="' + attr(row.name) + '">')
    for (const [k, value] of Object.entries(row.values))
      lines.push('<' + k + '>' + escape(value) + '</' + k + '>')
    lines.push('</sampleDataSet>')
  }
  return encode([...lines, '</sampleDataSets>', ''].join('\n'))
}
