// Run with: node --experimental-vm-modules --test tests/start_stop_test.mjs
// GNOME Shell disables the extension at any moment (lock, update, another
// extension being disabled) and may enable it again before the previous start
// has finished. There is one panel while it is enabled, and none otherwise.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anything, EventEmitter, loadModule, tick, Timers } from './helpers.mjs'

const DOCK = 'ubuntu-dock@ubuntu.com'

// The overview at login. Its startup animation waits for a layout, which the Shell
// gives only to an overview that is not hidden, and login ends after the animation.
class Overview extends EventEmitter {
  visible = false
  animated = null
  #layouts = []
  constructor(state) {
    super()
    this.state = state
    this._overview = {
      controls: {
        layout_manager: {
          ensureAllocation: () => new Promise((resolve) => this.#layouts.push(resolve)),
        },
      },
    }
  }
  async startupAnimation() {
    this.visible = true
    await this._overview.controls.layout_manager.ensureAllocation()
    this.state.layoutManager._startingUp = false
    this.state.layoutManager.emit('startup-complete')
  }
  async layout() {
    if (this.visible) this.#layouts.splice(0).forEach((resolve) => resolve())
    await tick()
  }
  hide() {
    if (!this.visible) return
    this.visible = false
    this.animated = this.state.animationInhibitors === 0
  }
}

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
    animationInhibitors: 0,
  }
  state.overview = new Overview(state)
  globalThis.global = {
    settings: {
      get_strv: () => [...state.disabledExtensions],
      set_strv: (key, value) => (state.disabledExtensions = value),
    },
  }
  const { default: DashToPanelExtension } = await loadModule('../src/extension.js', {
    'gi://GLib': { default: timers.GLib },
    'gi://St': {
      default: {
        Settings: {
          get: () => ({
            inhibit_animations: () => state.animationInhibitors++,
            uninhibit_animations: () => state.animationInhibitors--,
          }),
        },
      },
    },
    'resource:///org/gnome/shell/misc/signals.js': { EventEmitter },
    'resource:///org/gnome/shell/ui/main.js': {
      sessionMode: state.sessionMode,
      layoutManager: state.layoutManager,
      extensionManager: { _extensionOrder: dock ? [DOCK] : [] },
      overview: state.overview,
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

// GNOME Shell reads hasOverview when it starts the animation of the login, which
// can be while the extension still waits for the monitor data.
test('the overview does not start at login', async () => {
  const state = await load()
  state.values['hide-overview-on-startup'] = true
  state.layoutManager._startingUp = true
  const enabled = state.extension.enable()
  assert.equal(state.sessionMode.hasOverview, false)
  state.inits[0].resolve()
  await enabled
  assert.equal(state.sessionMode.hasOverview, false)
  state.layoutManager._startingUp = false
  state.layoutManager.emit('startup-complete')
  assert.equal(state.sessionMode.hasOverview, true)
  assert.equal(state.layoutManager.handlerCount, 0)
})

test('an overview that started before the extension closes at once and login ends', async () => {
  const state = await load()
  state.values['hide-overview-on-startup'] = true
  state.layoutManager._startingUp = true
  state.overview.startupAnimation()
  state.extension.enable()
  await tick()
  // hidden before its first layout, it would block the login
  assert.equal(state.overview.visible, true)
  await state.overview.layout()
  assert.equal(state.overview.visible, false)
  assert.equal(state.overview.animated, false)
  assert.equal(state.animationInhibitors, 0)
  assert.equal(state.layoutManager._startingUp, false)
  assert.equal(state.sessionMode.hasOverview, true)
  assert.equal(state.layoutManager.handlerCount, 0)
})

test('an overview that is open when login ends closes', async () => {
  // Ubuntu's Shell can start it whatever hasOverview says
  const state = await load()
  state.values['hide-overview-on-startup'] = true
  state.layoutManager._startingUp = true
  state.extension.enable()
  state.overview.startupAnimation()
  await state.overview.layout()
  assert.equal(state.layoutManager._startingUp, false)
  assert.equal(state.overview.visible, false)
  assert.equal(state.overview.animated, false)
})

test('the overview closes when the extension starts after the login', async () => {
  const state = await load()
  state.values['hide-overview-on-startup'] = true
  state.overview.visible = true
  state.extension.enable()
  await tick()
  assert.equal(state.overview.visible, false)
  assert.equal(state.overview.animated, false)
  // nothing would switch it on again
  assert.equal(state.sessionMode.hasOverview, true)
  assert.equal(state.layoutManager.handlerCount, 0)

  // only the first start belongs to the login
  state.extension.disable()
  state.overview.visible = true
  state.extension.enable()
  await tick()
  assert.equal(state.overview.visible, true)
})

test('the overview shows at login when the setting is off', async () => {
  for (const startingUp of [true, false]) {
    const state = await load()
    state.layoutManager._startingUp = startingUp
    if (startingUp) state.overview.startupAnimation()
    else state.overview.visible = true
    const enabled = state.extension.enable()
    assert.equal(state.sessionMode.hasOverview, true)
    state.inits[0].resolve()
    await enabled
    await state.overview.layout()
    assert.equal(state.layoutManager._startingUp, false)
    assert.equal(state.overview.visible, true)
    assert.equal(state.sessionMode.hasOverview, true)
  }
})

test('disabling during the login leaves the Shell as it was when the login ends', async () => {
  // The Shell shrinks and hides its interface when hasOverview is off, and shows it
  // again only when it is still off at the start of the animation.
  for (const restart of [false, true]) {
    const state = await load()
    state.values['hide-overview-on-startup'] = true
    state.layoutManager._startingUp = true
    state.extension.enable()
    state.extension.disable()
    assert.equal(state.sessionMode.hasOverview, false)
    if (restart) state.extension.enable()
    assert.equal(state.sessionMode.hasOverview, false)
    state.layoutManager._startingUp = false
    state.layoutManager.emit('startup-complete')
    assert.equal(state.sessionMode.hasOverview, true)
    assert.equal(state.layoutManager.handlerCount, 0)
  }
})

test('disabling before the overview is closed leaves it open', async () => {
  const state = await load()
  state.values['hide-overview-on-startup'] = true
  state.layoutManager._startingUp = true
  state.overview.startupAnimation()
  state.extension.enable()
  state.extension.disable()
  await state.overview.layout()
  assert.equal(state.overview.visible, true)
  assert.equal(state.layoutManager._startingUp, false)
  assert.equal(state.sessionMode.hasOverview, true)
  assert.equal(state.layoutManager.handlerCount, 0)
})

test('restarting before the overview is closed closes it', async () => {
  const state = await load()
  state.values['hide-overview-on-startup'] = true
  state.layoutManager._startingUp = true
  state.overview.startupAnimation()
  state.extension.enable()
  state.extension.disable()
  state.extension.enable()
  await state.overview.layout()
  assert.equal(state.overview.visible, false)
  assert.equal(state.layoutManager._startingUp, false)
  assert.equal(state.sessionMode.hasOverview, true)
})

test('locking during the login leaves the overview setting of each mode alone', async () => {
  const state = await load()
  state.values['hide-overview-on-startup'] = true
  state.layoutManager._startingUp = true
  state.extension.enable()
  // the Shell sets both values at every change of the session mode
  Object.assign(state.sessionMode, { currentMode: 'unlock-dialog', hasOverview: false })
  state.extension.disable()
  state.layoutManager._startingUp = false
  state.layoutManager.emit('startup-complete')
  assert.equal(state.sessionMode.hasOverview, false)
  assert.equal(state.layoutManager.handlerCount, 0)
})

test('unlocking during the login keeps the overview away', async () => {
  const state = await load()
  state.values['hide-overview-on-startup'] = true
  state.layoutManager._startingUp = true
  state.extension.enable()
  Object.assign(state.sessionMode, { currentMode: 'unlock-dialog', hasOverview: false })
  state.extension.disable()
  Object.assign(state.sessionMode, { currentMode: 'user', hasOverview: true })
  state.extension.enable()
  assert.equal(state.sessionMode.hasOverview, false)
  state.layoutManager._startingUp = false
  state.layoutManager.emit('startup-complete')
  assert.equal(state.sessionMode.hasOverview, true)
  assert.equal(state.layoutManager.handlerCount, 0)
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
