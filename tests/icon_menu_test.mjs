// Run with: node --experimental-vm-modules --test tests/icon_menu_test.mjs
// An icon takes its context menu and its own window previews with it when it
// goes, and nothing of another icon.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter, loadModule } from './helpers.mjs'

// GNOME Shell's PopupMenu, as far as opening, closing and destroying goes.
class PopupMenu extends EventEmitter {
  isOpen = false
  items = []
  _detailsItem = {}
  constructor(sourceActor) {
    super()
    this.sourceActor = sourceActor
    sourceActor.menus ??= new Set()
    sourceActor.menus.add(this)
    this.actor = new EventEmitter()
    menus.add(this)
  }
  open() {
    this.isOpen = true
    this.emit('open-state-changed', true)
  }
  close() {
    assert.ok(menus.has(this), 'call on a destroyed menu')
    if (!this.isOpen) return
    this.isOpen = false
    this.emit('open-state-changed', false)
  }
  addMenuItem(item) {
    this.items.push(item)
  }
  addAction(label) {
    const item = { label: { set_text() {} } }
    this.items.push(item)
    return item
  }
  removeAll() {
    this.items = []
  }
  setApp() {}
  _updateDetailsVisibility() {}
  destroy() {
    this.sourceActor.menus?.delete(this)
    this.close()
    menus.delete(this)
    this.actor.emit('destroy')
  }
}

const menus = new Set()
const overview = Object.assign(new EventEmitter(), { hide() {} })
const xdndHandler = {}
const display = new EventEmitter()
const activated = []
const values = {}
globalThis.global = {
  display,
  get_current_time: () => 10000,
  workspace_manager: { get_active_workspace: () => ({ index: () => 0 }) },
}

const GlobalSignalsHandler = class {
  items = []
  add(...items) {
    for (const [object, signals, callback] of items)
      for (const signal of [].concat(signals))
        this.items.push([object, object.connect(signal, callback)])
  }
  destroy() {
    for (const [object, id] of this.items) object.disconnect(id)
    this.items = []
  }
}

const settings = Object.assign(new EventEmitter(), {
  get_boolean: () => false,
  get_int: () => 0,
  get_string: (key) => values[key] ?? '',
  get_strv: (key) => values[key] ?? [],
})

const { TaskbarAppIcon, ShowAppsIconWrapper } = await loadModule('../src/appIcons.js', {
  'gi://GObject': { default: { registerClass: (...args) => args.at(-1) } },
  'gi://GLib': {
    default: { source_remove() {}, find_program_in_path: () => '/bin/true' },
  },
  'resource:///org/gnome/shell/ui/appDisplay.js': {
    AppIcon: class extends EventEmitter {
      _onDestroy() {}
      _removeMenuTimeout() {}
      _onKeyboardPopupMenu() {}
    },
  },
  'resource:///org/gnome/shell/ui/appMenu.js': { AppMenu: PopupMenu },
  'resource:///org/gnome/shell/ui/boxpointer.js': { PopupAnimation: {} },
  'resource:///org/gnome/shell/ui/dnd.js': { DragMotionResult: {} },
  'resource:///org/gnome/shell/ui/dash.js': {
    ShowAppsIcon: class extends EventEmitter {
      icon = {}
      toggleButton = Object.assign(new EventEmitter(), {
        hover: true,
        fake_release() {},
        set_hover() {},
        sync_hover() {},
        set_style() {},
      })
      show() {}
      destroy() {
        // unmapping an actor closes the menus that are connected to it
        for (const menu of this.menus ?? []) menu.close()
        this.destroyed = true
      }
    },
  },
  'resource:///org/gnome/shell/ui/main.js': {
    overview,
    xdndHandler,
    uiGroup: { add_child() {} },
    layoutManager: { dummyCursor: {} },
    activateWindow: (window) => activated.push(window),
  },
  'resource:///org/gnome/shell/ui/popupMenu.js': {
    PopupMenu,
    PopupMenuManager: class {
      addMenu() {}
    },
    PopupMenuItem: class extends EventEmitter {
      constructor(text) {
        super()
        this.text = text
      }
    },
  },
  'resource:///org/gnome/shell/misc/signals.js': { EventEmitter },
  'resource:///org/gnome/shell/extensions/extension.js': {
    gettext: (text) => text,
    ngettext: (text) => ({ format: () => text }),
  },
  './contextMenu.js': await loadModule('../src/contextMenu.js', {}),
  './utils.js': {
    DisplayWrapper: { getWorkspaceManager: () => globalThis.global.workspace_manager },
    GlobalSignalsHandler,
  },
  './extension.js': { SETTINGS: settings, DTP_EXTENSION: {}, TERMINALSETTINGS: settings },
})

const window = (monitor) => ({
  get_monitor: () => monitor,
  get_workspace: () => ({ index: () => 0 }),
  skip_taskbar: false,
})

const makeIcon = (properties = {}) =>
  Object.assign(new TaskbarAppIcon(), {
    app: { get_windows: () => [] },
    dtpPanel: { geom: { position: 0 }, monitor: { index: 1 } },
    _previewMenu: { close() {}, closeFor() {}, getCurrentAppIcon: () => null },
    _signalsHandler: new GlobalSignalsHandler(),
    _timeoutsHandler: { destroy() {} },
    _menuManager: { addMenu() {} },
    fake_release() {},
    set_hover() {},
    sync_hover() {},
    ...properties,
  })

test('the menu of an icon goes with the icon, open or closed', () => {
  for (const open of [true, false]) {
    const icon = makeIcon()
    icon._onMenuPoppedDown = () => assert.fail('the icon is already going')
    icon.popupMenu()
    assert.equal(menus.size, 1)
    if (!open) {
      const atDestroy = icon._onMenuPoppedDown
      icon._onMenuPoppedDown = () => {}
      icon._menu.close()
      icon._onMenuPoppedDown = atDestroy
    }
    icon._onDestroy()
    assert.equal(menus.size, 0)
    assert.equal(overview.handlerCount, 0)
    assert.equal(settings.handlerCount, 0)
    assert.equal(icon.menus.size, 0)
  }
})

test('an icon that goes closes only its own previews', () => {
  const calls = []
  const icon = makeIcon({
    _previewMenu: {
      close: () => calls.push('all'),
      closeFor: (appIcon) => calls.push(appIcon === icon ? 'own' : 'other'),
    },
  })
  icon._onDestroy()
  assert.equal(calls.join(), 'own')
})

test('a menu that the Shell destroyed first is not used again', () => {
  const icon = makeIcon({ _onMenuPoppedDown() {} })
  icon.popupMenu()
  icon._menu.destroy()
  overview.emit('hiding')
  icon._onDestroy()
  assert.equal(menus.size, 0)

  // and the icon can open a new one
  const other = makeIcon({ _onMenuPoppedDown() {} })
  other.popupMenu()
  other._menu.destroy()
  other.popupMenu()
  assert.equal(menus.size, 1)
  other._onDestroy()
  assert.equal(menus.size, 0)
})

test('the menu of the Show Applications button goes with the button', () => {
  values['context-menu-entries'] = '[]'
  const settingsHandlers = settings.handlerCount
  for (const [open, onPanel] of [[true, false], [true, true], [false, false]]) {
    const wrapper = new ShowAppsIconWrapper({ geom: { position: 0, innerSize: 48 } })
    let told = 0
    wrapper.popupMenu(onPanel ? {} : null)
    if (!open) wrapper._menu.close()
    wrapper.connect('menu-state-changed', () => told++)
    wrapper.destroy()
    assert.equal(menus.size, 0)
    assert.equal(overview.handlerCount, 0)
    assert.equal(wrapper.realShowAppsIcon.menus.size, 0)
    assert.equal(settings.handlerCount, settingsHandlers)
    // the taskbar, which listens to this, is already gone
    assert.equal(told, 0)
  }
})

test('a context menu setting that cannot be read leaves the other items', () => {
  for (const [entries, titles] of [
    ['[{"title": "Files"', []],
    ['null', []],
    ['{}', []],
    ['[{"title": "Files", "cmd": "nautilus"}, {"title": "x"}, null, 5]', ['Files']],
  ]) {
    values['context-menu-entries'] = entries
    const wrapper = new ShowAppsIconWrapper({ geom: { position: 0, innerSize: 48 } })
    wrapper.popupMenu()
    const texts = wrapper._menu.items.map((item) => item.text)
    assert.ok(texts.includes('Dash to Panel Settings'))
    assert.deepEqual(texts.filter((text) => ['Files', 'x'].includes(text)), titles)
    wrapper.destroy()
  }
})

test('dragging a file over an icon shows the window of that monitor', () => {
  const windows = [window(0), window(1)]
  const icon = makeIcon({ app: { get_windows: () => windows }, _nWindows: 1 })
  activated.length = 0
  settings.get_boolean = (key) => key == 'multi-monitors' || key == 'isolate-monitors'
  icon.handleDragOver(xdndHandler)
  assert.equal(activated.length, 1)
  assert.equal(windows.indexOf(activated[0]), 1)
  settings.get_boolean = () => false
})

test('clicking an icon does not pretend that a window is being moved', async () => {
  let moves = 0
  display.connect('grab-op-begin', () => moves++)
  const icon = makeIcon({ _launchNewInstance() {}, _nWindows: 0 })
  icon.activate(1, 0, false)
  assert.equal(moves, 0)
})
