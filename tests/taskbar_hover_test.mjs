// Run with: node --experimental-vm-modules --test tests/taskbar_hover_test.mjs
// Pointing at a taskbar icon scrolls to it and shows its label after a delay.
// Nothing happens when the icon has gone by then.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anything, EventEmitter, loadModule } from './helpers.mjs'

const done = []

const { Taskbar } = await loadModule('../src/taskbar.js', {
  'gi://GObject': { default: { registerClass: (...args) => args.at(-1) } },
  'gi://St': { default: { Widget: class {}, Side: {} } },
  'resource:///org/gnome/shell/ui/dash.js': {
    DashItemContainer: class extends EventEmitter {
      setChild(child) {
        this.child = child
      }
      setLabelText() {}
      hideLabel() {}
    },
  },
  'resource:///org/gnome/shell/misc/signals.js': { EventEmitter },
  './appIcons.js': {
    TaskbarAppIcon: class extends EventEmitter {
      icon = { setIconSize() {} }
      shouldShowTooltip() {
        return this.hover
      }
    },
    ItemShowLabel: () => done.push('label'),
  },
  './extension.js': { SETTINGS: { get_boolean: () => false }, tracker: {} },
  './utils.js': { ensureActorVisibleInScrollView: () => done.push('scroll') },
})

// Points at a new icon; the result runs what was planned for later.
function hover() {
  done.length = 0
  const timeouts = new Map()
  const taskbar = Object.assign(Object.create(Taskbar.prototype), {
    dtpPanel: anything,
    _scrollView: {},
    _signalsHandler: { add() {} },
    _timeoutsHandler: {
      add: ([name, , callback]) => timeouts.set(name, callback),
      getId: (name) => timeouts.has(name),
      remove: (name) => timeouts.delete(name),
    },
  })
  const icon = taskbar._createAppItem({ get_name: () => 'App' }, null, false).child
  icon.hover = true
  icon.emit('notify::hover')
  return { icon, run: () => [...timeouts.values()].forEach((callback) => callback()) }
}

test('the taskbar scrolls to the icon and shows its label', () => {
  const { run } = hover()
  assert.equal(done.length, 0)
  run()
  assert.equal(done.sort().join(), 'label,scroll')
})

test('nothing happens when the icon has gone', () => {
  const { icon, run } = hover()
  icon._destroyed = true
  run()
  assert.equal(done.length, 0)
})
