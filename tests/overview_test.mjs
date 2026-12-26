// Run with: node --experimental-vm-modules --test tests/overview_test.mjs
// The number keys start the apps of the taskbar, and those of GNOME Shell again
// when the option or the extension is switched off.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anything, EventEmitter, loadModule } from './helpers.mjs'

const SHELL_KEYS = Array.from({ length: 9 }, (_, i) => [
  `switch-to-application-${i + 1}`,
  `open-new-window-application-${i + 1}`,
]).flat()

const values = {}
const keybindings = new Set()
const stage = new EventEmitter()
const App = class {}
App.prototype.activate = () => 'original'
const activeWorkspace = { index: () => 0 }
const activated = []
globalThis.global = { stage, window_manager: new EventEmitter() }

const { Overview } = await loadModule('../src/overview.js', {
  'gi://Gio': { default: { Settings: class {} } },
  'gi://Shell': { default: { App } },
  'gi://Clutter': { default: { ModifierType: { SUPER_MASK: 64, MOD1_MASK: 8, SHIFT_MASK: 1, CONTROL_MASK: 4 } } },
  'resource:///org/gnome/shell/ui/main.js': {
    wm: { _switchToApplication() {}, _openNewApplicationWindow() {} },
    overview: anything,
    activateWindow: (window) => activated.push(window),
  },
  'resource:///org/gnome/shell/ui/windowManager.js': { SHELL_KEYBINDINGS_SCHEMA: 'keys' },
  'resource:///org/gnome/shell/extensions/extension.js': {
    InjectionManager: class {
      overrideMethod() {}
      clear() {}
    },
  },
  './extension.js': {
    SETTINGS: {
      get_string: (key) => values[key] ?? '',
      get_boolean: (key) => !!values[key],
      get_int: () => 0,
    },
  },
  './utils.js': {
    ...Object.fromEntries(
      ['GlobalSignalsHandler', 'TimeoutsHandler'].map((name) => [
        name,
        class {
          add() {}
          addWithLabel() {}
          removeWithLabel() {}
          remove() {}
          destroy() {}
        },
      ]),
    ),
    InjectionsHandler: class {
      addWithLabel(label, [object, name, method]) {
        this.original = [object, name, object[name]]
        object[name] = method
      }
      removeWithLabel() {
        if (this.original) this.original[0][this.original[1]] = this.original[2]
        this.original = null
      }
      destroy() {
        this.removeWithLabel()
      }
    },
    DisplayWrapper: {
      getWorkspaceManager: () => ({ get_active_workspace: () => activeWorkspace }),
    },
    // these two do nothing for a key binding that is already there, or not
    addKeybinding: (key) => keybindings.add(key),
    removeKeybinding: (key) => keybindings.delete(key),
    getScaleFactor: () => 1,
  },
})

function makeOverview() {
  const overview = new Overview({ allPanels: [] })
  overview._toggleHotkeysNumberOverlay = () => {}
  overview._showOverlay = () => {}
  return overview
}

function makePanel(icons = []) {
  return {
    taskbar: { _getAppIcons: () => icons },
    panelManager: { allPanels: [] },
  }
}

test('the number keys of the Shell come back, whatever keys were chosen', () => {
  for (const before of ['BOTH', 'NUM_ROW', 'NUM_KEYPAD'])
    for (const after of ['BOTH', 'NUM_ROW', 'NUM_KEYPAD']) {
      keybindings.clear()
      SHELL_KEYS.forEach((key) => keybindings.add(key))
      Object.assign(values, { 'hot-keys': true, 'shortcut-num-keys': before })
      const overview = makeOverview()
      overview._enableHotKeys()
      assert.equal(keybindings.has('switch-to-application-1'), false)

      // the preferences write the new value first
      values['shortcut-num-keys'] = after
      overview._resetHotkeys()
      overview._disableHotKeys()
      assert.deepEqual([...keybindings].sort(), [...SHELL_KEYS].sort())
    }
})

function cycle(overview) {
  const icon = Object.assign(new EventEmitter(), {
    app: 'app',
    window: null,
    _nWindows: 2,
    grab_key_focus() {},
    _previewMenu: { open() {}, close() {}, focusNext() {}, activateFocused() {} },
  })
  Object.assign(values, { 'shortcut-previews': true })
  overview.enable(makePanel([icon]))
  overview._activateApp(0, 0)
  assert.equal(stage.handlerCount, 1)
  return icon
}

test('choosing a window with a number key ends when the extension is disabled', () => {
  const overview = makeOverview()
  const icon = cycle(overview)
  overview.disable()
  assert.equal(stage.handlerCount, 0)
  assert.equal(icon.handlerCount, 0)
})

test('it also ends when the icon went during the choice', () => {
  const overview = makeOverview()
  const icon = cycle(overview)
  icon._destroyed = true
  icon.disconnect = () => assert.fail('call on a destroyed icon')
  overview.disable()
  assert.equal(stage.handlerCount, 0)
})

test('with isolated workspaces, a window without a workspace is skipped', () => {
  Object.assign(values, { 'isolate-workspaces': true, 'hot-keys': false })
  const overview = makeOverview()
  overview.enable(makePanel())
  const here = { get_workspace: () => activeWorkspace }
  const app = Object.assign(new App(), {
    get_windows: () => [{ get_workspace: () => null }, here],
    is_on_workspace: () => true,
    open_new_window: () => assert.fail('there is a window'),
  })
  app.activate()
  assert.ok(activated.at(-1) === here)
  overview.disable()
  assert.equal(new App().activate(), 'original')
})
