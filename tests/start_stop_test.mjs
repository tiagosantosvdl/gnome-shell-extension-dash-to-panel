// Run with: node --experimental-vm-modules --test tests/start_stop_test.mjs
// GNOME Shell disables the extension at any moment (lock, update, another
// extension being disabled) and may enable it again before the previous start
// has finished. There is one panel while it is enabled, and none otherwise.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anything, EventEmitter, loadModule, tick, Timers } from './helpers.mjs'

const DOCK = 'ubuntu-dock@ubuntu.com'

async function load({ dock, dockDisabled, windows = [] } = {}) {
  const timers = new Timers()
  const state = {
    timers,
    panels: 0,
    inits: [],
    values: { 'prefs-opened': false, 'hide-overview-on-startup': false },
    disabledExtensions: dockDisabled ? [DOCK] : [],
    opened: 0,
    activated: [],
    sessionMode: { hasOverview: true, currentMode: 'user' },
    layoutManager: Object.assign(new EventEmitter(), {
      _startingUp: false,
      uiGroup: anything,
    }),
  }
  globalThis.global = {
    settings: {
      get_strv: () => [...state.disabledExtensions],
      set_strv: (key, value) => (state.disabledExtensions = value),
    },
  }
  const { default: DashToPanelExtension } = await loadModule('../src/extension.js', {
    'gi://GLib': { default: timers.GLib },
    'resource:///org/gnome/shell/misc/config.js': { PACKAGE_VERSION: '50.1' },
    'resource:///org/gnome/shell/misc/signals.js': { EventEmitter },
    'resource:///org/gnome/shell/ui/main.js': {
      sessionMode: state.sessionMode,
      layoutManager: state.layoutManager,
      extensionManager: { _extensionOrder: dock ? [DOCK] : [] },
      overview: { hide() {} },
      activateWindow: (window) => state.activated.push(window),
    },
    'resource:///org/gnome/shell/extensions/extension.js': {
      Extension: class {
        path = '/'
        getSettings() {
          return {
            get_boolean: (key) => state.values[key],
            set_boolean: (key, value) => (state.values[key] = value),
            get_int: () => 0,
          }
        }
        openPreferences() {
          state.opened++
        }
      },
    },
    './panelSettings.js': {
      init: () =>
        new Promise((resolve, reject) => state.inits.push({ resolve, reject })),
      disable() {},
      clearCache() {},
      adjustMonitorSettings() {},
    },
    './panelManager.js': {
      PanelManager: class {
        enable() {
          state.panels++
        }
        disable() {
          state.panels--
        }
      },
    },
    './utils.js': { getAllMetaWindows: () => windows },
  })
  state.extension = new DashToPanelExtension({})
  return state
}

test('the panel appears after the start and goes at the end', async () => {
  const state = await load()
  const enabled = state.extension.enable()
  assert.equal(state.panels, 0)
  state.inits[0].resolve()
  await enabled
  assert.equal(state.panels, 1)
  state.extension.disable()
  assert.equal(state.panels, 0)
})

test('disabling during the start leaves no panel', async () => {
  const state = await load()
  const enabled = state.extension.enable()
  state.extension.disable()
  state.inits[0].resolve()
  await enabled
  assert.equal(state.panels, 0)
})

test('disabling and enabling during the start gives one panel', async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const state = await load()
    const first = state.extension.enable()
    state.extension.disable()
    const second = state.extension.enable()
    for (const i of order) {
      state.inits[i].resolve()
      await tick()
    }
    await Promise.all([first, second])
    assert.equal(state.panels, 1)
    state.extension.disable()
    assert.equal(state.panels, 0)
  }
})

test('there is a panel when the monitors cannot be read', async () => {
  const state = await load()
  const enabled = state.extension.enable()
  state.inits[0].reject(new Error('no display state'))
  await enabled
  assert.equal(state.panels, 1)
})

test('Ubuntu Dock is disabled before the panel appears', async () => {
  for (const dockDisabled of [false, true]) {
    const state = await load({ dock: true, dockDisabled })
    const enabled = state.extension.enable()
    state.inits[0].resolve()
    await enabled
    assert.equal(state.panels, 0)
    assert.equal(state.disabledExtensions.join(), DOCK)
    state.timers.run()
    assert.equal(state.panels, 1)
  }
})

test('there is one panel when disabling Ubuntu Dock restarts the extension', async () => {
  // the Shell does this when the dock was enabled before this extension
  const state = await load({ dock: true })
  const { set_strv: setStrv } = globalThis.global.settings
  globalThis.global.settings.set_strv = (key, value) => {
    setStrv(key, value)
    state.extension.disable()
    state.extension.enable()
  }
  const enabled = state.extension.enable()
  state.inits[0].resolve()
  await enabled
  state.inits[1].resolve()
  await tick()
  state.timers.run()
  assert.equal(state.panels, 1)
  state.extension.disable()
  assert.equal(state.panels, 0)
})

test('disabling while waiting for Ubuntu Dock leaves no panel', async () => {
  const state = await load({ dock: true })
  for (let i = 0; i < 2; i++) {
    const enabled = state.extension.enable()
    state.inits[i].resolve()
    await enabled
    state.extension.disable()
    assert.equal(state.timers.pending.size, 0)
    assert.equal(state.panels, 0)
  }
})

test('locking leaves the overview setting of the lock screen alone', async () => {
  const state = await load()
  const enabled = state.extension.enable()
  state.inits[0].resolve()
  await enabled
  // the Shell changes the session mode first, and then disables extensions
  state.sessionMode.hasOverview = false
  state.extension.disable()
  assert.equal(state.sessionMode.hasOverview, false)
})

test('the overview that is skipped at login is available afterwards', async () => {
  for (const disableEarly of [false, true]) {
    const state = await load()
    state.values['hide-overview-on-startup'] = true
    state.layoutManager._startingUp = true
    const enabled = state.extension.enable()
    state.inits[0].resolve()
    await enabled
    assert.equal(state.sessionMode.hasOverview, false)
    if (disableEarly) state.extension.disable()
    else state.layoutManager.emit('startup-complete')
    assert.equal(state.sessionMode.hasOverview, true)
    assert.equal(state.layoutManager.handlerCount, 0)
    if (!disableEarly) state.extension.disable()
  }
})

test('the preferences open again after they were closed the hard way', async () => {
  const state = await load()
  state.extension.enable()
  state.values['prefs-opened'] = true
  state.extension.openPreferences()
  assert.equal(state.opened, 1)
})

test('preferences that are open are shown', async () => {
  const window = { title: 'Dash to Panel', wm_class: 'org.gnome.Shell.Extensions' }
  const state = await load({ windows: [window] })
  state.extension.enable()
  state.values['prefs-opened'] = true
  state.extension.openPreferences()
  assert.equal(state.opened, 0)
  assert.equal(state.activated.length, 1)
})
