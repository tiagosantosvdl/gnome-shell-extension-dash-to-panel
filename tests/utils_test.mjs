// Run with: node --experimental-vm-modules --test tests/utils_test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadModule, Timers } from './helpers.mjs'

const timers = new Timers()
const { TimeoutsHandler, ensureActorVisibleInScrollView } = await loadModule(
  '../src/utils.js',
  { 'gi://GLib': { default: timers.GLib } },
)

test('a named timeout replaces the previous one and does not pile up', () => {
  const handler = new TimeoutsHandler()
  let calls = 0
  for (let i = 0; i < 100; i++) handler.add(['hover', 100, () => calls++])
  handler.add(['label', 100, () => calls++])
  assert.equal(timers.pending.size, 2)
  assert.equal(handler._storage.generic.length, 2)

  timers.run()
  assert.equal(calls, 2)
  assert.equal(handler.getId('hover'), 0)
})

test('destroying the handler removes every pending timeout, each time', () => {
  const handler = new TimeoutsHandler()
  for (let i = 0; i < 2; i++) {
    handler.add(['hover', 100, () => assert.fail('removed')])
    handler.add(['label', 100, () => assert.fail('removed')])
    handler.add(['hover', 100, () => assert.fail('removed')])
    handler.destroy()
    assert.equal(timers.pending.size, 0)
  }
})

test('scrolling to an icon that has left the taskbar does nothing', () => {
  const adjustment = { get_values: () => [0, 0, 100, 1, 10, 50] }
  const scrollView = { vadjustment: adjustment, hadjustment: adjustment }
  const actor = {
    get_allocation_box: () => ({ x1: 0, x2: 10, y1: 0, y2: 10 }),
    get_parent: () => null,
  }
  assert.deepEqual(ensureActorVisibleInScrollView(scrollView, actor, 0), [0, 0])
})
