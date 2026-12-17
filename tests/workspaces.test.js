import test from 'node:test'
import assert from 'node:assert/strict'
import { tools } from '../app/ui.js'
import { workspaceLibrary, presetNames, newLayoutName, layoutName } from '../app/workspace-state.js'
import { relative, floatingRect } from '../app/workspace-dock.js'

const lib = workspaceLibrary(tools)
test('each preset has one entry per toolbar group and round trips through a portable, data-only file', () => {
  for (const key of Object.keys(presetNames)) {
    const layout = lib.builtIn(key)
    assert.equal(new Set(layout.order).size, lib.slots.length)
    for (const s of lib.slots) assert(layout.order.includes(s))
    const result = lib.read(lib.write('我的 · ' + key, layout))
    assert.deepEqual(result.layout, layout)
    layout.top.x = 1
    assert.notEqual(layout.top.x, lib.builtIn(key).top.x)
    const saved = lib.shelf({ active: 'my0', custom: [result], draft: result.layout })
    saved.draft.order.reverse()
    assert.notDeepEqual(saved.custom[0].layout.order, saved.draft.order)
  }
})
test('workspace data rejects malformed state, unsupported fields, unsafe selectors and positions', () => {
  const good = lib.builtIn('basic')
  for (const o of [
    { columns: 7 },
    { order: ['move', 'move'] },
    { upper: 'layers' },
    { timeline: true },
    { width: 230 },
    { width: Infinity },
    { top: { ...good.top, x: -2 } },
    { actions: { open: true, x: NaN, y: 0 } },
    { hidden: ['body'] },
    { topTabs: ['password'] },
    { extra: {} },
    { order: [{}] },
    JSON.parse('{"__proto__":{"x":true}}'),
    { path: '/secret' },
    { analysis: { ...good.analysis, html: '<div>' } },
  ]) {
    assert.throws(() => lib.layout(o))
  }
  assert.throws(() => lib.shelf({ active: 'my1', custom: [], draft: good }))
  assert.throws(() => lib.shelf({ active: 'basic', custom: [{ name: '摄影', layout: good }], draft: good }))
  for (const s of ['', {}, 'foo\nbar', '\x00', '\u202e', '0'.repeat(49)]) assert.throws(() => layoutName(s))
  assert.equal(newLayoutName('摄影', [{ name: '摄影 2' }]), '摄影 3')
  assert.throws(() => lib.read(lib.write('Ok', good).replace('PhotoSuper.Workspace', 'Unrelated')))
  assert.throws(() => lib.read('{}'))
})
test('panel positions adapt to another display and always keep the handle within reach', () => {
  const a = lib.builtIn('basic').bottom
  for (const [w, h] of [
    [1950, 1050],
    [750, 612],
    [600, 385],
    [279, 240],
  ]) {
    for (const fraction of [0, 0.32, 1]) {
      const p = floatingRect({ ...a, x: fraction, y: fraction }, w, h)
      assert(p.x >= 0 && p.y >= 0 && p.x + p.w <= w && p.y + p.h <= h)
      assert(Math.abs(relative(p.x, w, p.w) - fraction) <= 1 / Math.max(1, w - p.w))
    }
  }
})
