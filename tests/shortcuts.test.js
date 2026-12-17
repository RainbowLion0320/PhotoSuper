import test from 'node:test'
import assert from 'node:assert/strict'
import { shortcutRows } from '../app/shortcut-catalog.js'
import { shortcutKey, eventKey, kysKey } from '../core/shortcut-key.js'
import { readKys } from '../core/kys.js'
import { kysBindings } from '../core/kys-map.js'
import { shortcutModel } from '../core/shortcuts.js'

const m = shortcutModel(shortcutRows)
const xml = `\ufeff<?xml version="1.0" encoding="UTF-8"?>\r\n<photoshop-keyboard-shortcuts version="4" filename="自定🎨" multi-undo="1">
  <command kind="static" id="10" name="N &amp; N" vendor="1"><shortcut>Cmd+N</shortcut><keep a="1"/><shortcut>F1</shortcut></command>
  <command kind="static" id="20" name="O"><shortcut>Cmd+N</shortcut></command>
  <command kind="dynamic" name="Liquify"><shortcut>Shift+Cmd+X</shortcut></command>
  <command kind="dynamic" name="file:///a.jsx"><shortcut>F2</shortcut></command>
  <tool name="画笔" type="1" key="1886286946">B</tool>
  <taskspace name="Select and Mask"><tool name="画笔" type="1" key="1886286946">E</tool></taskspace>
</photoshop-keyboard-shortcuts>`
const bytes = (s) => new TextEncoder().encode(s)
test('all KYS mappings point to editor commands, portable keys follow physical positions', () => {
  for (const k of kysBindings.keys()) assert.equal(m.lookup(k).id, k)
  assert.equal(shortcutKey('Cmd++'), 'Mod+=')
  assert.equal(shortcutKey('Ctrl+Shift+X'), 'Mod+Shift+X')
  assert.equal(shortcutKey('Ctrl+'), null)
  assert.equal(kysKey('Shift+[', 'mac', true), '{')
  assert.equal(
    eventKey({ code: 'KeyK', key: '', metaKey: true, shiftKey: true, altKey: true }),
    'Mod+Alt+Shift+K',
  )
  assert.equal(eventKey({ isComposing: true, key: 'x' }), null)
  assert.equal(m.resolved(m.preset()).conflicts.length, 0)
})
test('KYS retains BOM, line endings, unknown dynamic commands and nested scopes as inert bytes', () => {
  const { profile: p, report: r } = m.read(bytes(xml))
  assert.equal(r.unsupported[0].reason, 'unmapped')
  assert.equal(r.warnings.length, 1)
  assert.deepEqual(p.bindings.new, ['F1'])
  assert.deepEqual(p.bindings.open, [])
  assert.equal(p.bindings['tool-brush'], undefined)
  assert.deepEqual(m.write(p, 'kys').bytes, bytes(xml))
  const { profile } = m.apply(p, { bindings: { new: ['Mod+Alt+N', 'F11'] } })
  const out = m.write(profile, 'kys')
  assert.deepEqual(out.changed, ['new'])
  assert.deepEqual(out.bytes, bytes(xml.replace('Cmd+N', 'Opt+Cmd+N').replace('>F1<', '>F11<')))
  assert.deepEqual(m.read(out.bytes).profile.bindings.new, ['Mod+Alt+N', 'F11'])
  assert(!new TextDecoder().decode(m.write(profile).bytes).includes('a.jsx'))
})
test('shortcut conflicts require explicit replacement, shared tools and per-menu visibility survive JSON', () => {
  const p = m.preset()
  assert.throws(() => m.apply(p, { bindings: { palette: ['Ctrl+N'] } }), /冲突/)
  const change = m.apply(p, {
    bindings: { palette: ['Ctrl+N'], 'tool-brush': ['V'] },
    replace: true,
    hidden: ['new'],
    colors: { new: 'green' },
    cycle: 'direct',
  })
  assert.deepEqual(change.displaced, [{ id: 'new', key: 'Mod+N' }])
  const read = m.read(m.write(change.profile).bytes)
  assert.deepEqual(read.profile, change.profile)
  assert(m.resolved(read.profile).groups.some((g) => g.key === 'V' && g.ids.includes('tool-brush')))
  assert.throws(() => m.preset({ bindings: { constructor: ['F9'] } }))
  assert.throws(() => m.apply(p, { colors: { new: 'url(foo)' } }))
  assert.throws(() => m.apply(p, { hidden: ['palette'] }))
  assert.throws(() => m.apply(p, { bindings: { new: ['F3'], open: ['F3'] }, replace: true }), /冲突/)
})
test('fresh KYS supports Mac and Windows, XML errors and active content stop import', () => {
  for (const platform of ['mac', 'win']) {
    const out = m.write(m.preset({ name: '<hello> & "world"' }), 'kys', platform)
    assert.equal(readKys(out.bytes).platform, platform)
    assert.equal(m.write(m.read(out.bytes).profile, 'kys').identical, true)
  }
  assert.throws(() => readKys(xml + 'tail'), /XML/)
  assert.throws(() => readKys(xml.replace('<photoshop-', '<!DOCTYPE a><photoshop-')), /实体/)
  assert.throws(() => readKys(xml.replace('<photoshop-', '<?load script?><photoshop-')), /处理指令/)
  assert.throws(() => readKys(xml.replace('version="4"', 'version="9"')), /第 4 版/)
  assert.throws(() =>
    m.read(bytes(JSON.stringify({ format: 'PhotoSuper.Shortcuts', version: 1, profile: { source: xml } }))),
  )
})
