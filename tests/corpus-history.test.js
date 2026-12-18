import test from 'node:test'
import assert from 'node:assert/strict'
import { xmpSoftware } from '../core/info-xmp.js'
const xmpHistoryTool = data => xmpSoftware(data)?.historyTool

const xml = (events, subject = '') =>
  new TextEncoder().encode(
    `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
    xmlns:event="http://ns.adobe.com/xap/1.0/sType/ResourceEvent#"
    xmlns:m="http://ns.adobe.com/xap/1.0/mm/">
    <rdf:Description rdf:about="${subject}"><m:History><rdf:Seq>${events}</rdf:Seq></m:History></rdf:Description>
  </rdf:RDF>`,
  )

test('round-trip reports keep VersionInfo separate from the last named XMP event', () => {
  const original = '<rdf:li event:softwareAgent="Adobe Photoshop 21.0 (Windows)"/>'
  const save =
    '<rdf:li><rdf:Description><event:softwareAgent>Affinity Designer 2</event:softwareAgent></rdf:Description></rdf:li>'
  assert.equal(xmpHistoryTool(xml(original + save)), 'Affinity Designer')
  assert.equal(xmpHistoryTool(xml(save + original)), 'Adobe Photoshop')
  assert.equal(xmpHistoryTool(xml(original + '<rdf:li/>')), undefined)
  assert.equal(xmpHistoryTool(xml(save, 'unrelated')), undefined)
  assert.equal(xmpHistoryTool(xml('<rdf:li event:softwareAgent="private details"/>')), 'Other')
  assert.equal(xmpHistoryTool(xml('<rdf:li>')), undefined)
  assert.equal(xmpHistoryTool(new Uint8Array()), undefined)
})

test('CS3 CreatorTool alone is never counted as a Photoshop save event', () => {
  const noHistory = new TextEncoder().encode(
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:xap="http://ns.adobe.com/xap/1.0/">' +
      '<rdf:Description xap:CreatorTool="Adobe Photoshop CS3 Windows"/></rdf:RDF>',
  )
  assert.deepEqual(xmpSoftware(noHistory), { creatorTool: 'Adobe Photoshop', historyTool: undefined })
})
