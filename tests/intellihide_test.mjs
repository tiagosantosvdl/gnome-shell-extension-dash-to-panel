// Run with: node --experimental-vm-modules --test tests/intellihide_test.mjs
// Auto-hide watches the pointer, and keeps a full-screen window from being shown
// directly while the panel is visible. Neither may stay behind afterwards.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anything, EventEmitter, loadModule, tick, Timers } from './helpers.mjs'

async function load(panelCount = 1) {
  const timers = new Timers()
  const state = { watches: new Set(), unredirect: true, watcherReady: null }
  const watcher = {
    addWatch: () => {
      const watch = {}
      state.watches.add(watch)
      return watch
    },
    _removeWatch: (watch) => assert.ok(state.watches.delete(watch)),
  }
  const values = {
    intellihide: true,
    'intellihide-use-pointer': true,
    'intellihide-persisted-state': -1,
  }
  globalThis.global = { backend: { capabilities: 0 }, get_pointer: () => [0, 0, 0] }
  const { Intellihide, updateDisplayUnredirect } = await loadModule('../src/intellihide.js', {
    'gi://Meta': { default: { BackendCapabilities: { BARRIERS: 1 } } },
    'gi://St': { default: { Side: { TOP: 0 } } },
    'resource:///org/gnome/shell/ui/main.js': {
      layoutManager: { _startingUp: false, _queueUpdateRegions() {} },
      overview: new EventEmitter(),
    },
    './pointerWatcher.js': {
      getPointerWatcher: () =>
        new Promise((resolve) => {
          state.watcherReady = () => resolve(watcher)
          if (state.instant) resolve(watcher)
        }),
    },
    './extension.js': {
      NOTIFICATIONSSETTINGS: anything,
      SETTINGS: {
        connect: () => 1,
        disconnect() {},
        get_boolean: (key) => !!values[key],
        get_int: (key) => values[key] ?? 0,
        get_string: () => '',
      },
    },
    './utils.js': {
      GlobalSignalsHandler: class {
        items = []
        add(...items) {
          for (const [object, signals, callback] of items)
            for (const signal of [].concat(signals))
              if (object instanceof EventEmitter)
                this.items.push([object, object.connect(signal, callback)])
        }
        destroy() {
          for (const [object, id] of this.items) object.disconnect(id)
          this.items = []
        }
      },
      TimeoutsHandler: class {
        add() {}
        getId() {}
        remove() {}
        destroy() {}
      },
      getTrackedActorData: () => ({}),
      setDisplayUnredirect: (enable) => (state.unredirect = enable),
      stopAnimations() {},
    },
  })

  class PanelBox extends EventEmitter {
    #visible = true
    translation_x = 0
    translation_y = 0
    get visible() {
      return this.#visible
    }
    set visible(visible) {
      if (visible === this.#visible) return
      this.#visible = visible
      this.emit('notify::visible')
    }
  }
  const panelManager = { allPanels: [], proximityManager: anything }
  state.panels = Array.from({ length: panelCount }, () => {
    const panel = {
      panelManager,
      panelBox: new PanelBox(),
      geom: { position: 0, vertical: false },
      monitor: {},
      taskbar: { previewMenu: new EventEmitter() },
    }
    panel.intellihide = new Intellihide(panel)
    panelManager.allPanels.push(panel)
    return panel
  })
  state.rebuilt = () => updateDisplayUnredirect(panelManager.allPanels)
  state.values = values
  state.timers = timers
  return state
}

test('the pointer is watched only while auto-hide is on', async () => {
  const state = await load()
  state.instant = true
  const { intellihide } = state.panels[0]
  intellihide.enable()
  await tick()
  assert.equal(state.watches.size, 1)
  intellihide.reset()
  await tick()
  assert.equal(state.watches.size, 1)
  intellihide.disable()
  await tick()
  assert.equal(state.watches.size, 0)
})

test('no pointer watch is left when the panel goes while it is being added', async () => {
  const state = await load()
  const { intellihide } = state.panels[0]
  intellihide.enable()
  const first = state.watcherReady
  intellihide.disable()
  first()
  await tick()
  assert.equal(state.watches.size, 0)

  // a reset during the wait leaves one
  intellihide.enable()
  const second = state.watcherReady
  intellihide.reset()
  const third = state.watcherReady
  second()
  third()
  await tick()
  assert.equal(state.watches.size, 1)
})

test('switching auto-hide off lets full-screen windows be shown directly again', async () => {
  for (const visible of [true, false]) {
    const state = await load()
    const [{ intellihide, panelBox }] = state.panels
    intellihide.enable()
    panelBox.visible = false
    assert.equal(state.unredirect, true)
    panelBox.visible = true
    assert.equal(state.unredirect, false)
    panelBox.visible = visible
    intellihide.disable()
    assert.equal(panelBox.visible, true)
    assert.equal(state.unredirect, true)
  }
})

test('a panel on another monitor that is still auto-hiding is not covered', async () => {
  const state = await load(2)
  const [first, second] = state.panels
  first.intellihide.enable()
  second.intellihide.enable()
  second.panelBox.visible = false
  second.panelBox.visible = true
  first.intellihide.disable()
  assert.equal(state.unredirect, false)
  second.intellihide.disable()
  assert.equal(state.unredirect, true)
})

test('a panel that is still visible after a rebuild is not covered', async () => {
  const state = await load(2)
  const [first, second] = state.panels
  state.rebuilt()
  assert.equal(state.unredirect, true)
  first.intellihide.enable()
  second.intellihide.enable()
  first.panelBox.visible = false
  state.rebuilt()
  assert.equal(state.unredirect, false)
  second.panelBox.visible = false
  state.rebuilt()
  assert.equal(state.unredirect, true)
})
