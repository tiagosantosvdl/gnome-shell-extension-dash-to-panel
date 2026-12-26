// Run with: node --experimental-vm-modules --test tests/app_icon_idle_test.mjs
// The icon geometry update is deferred to an idle. No such idle may run on a
// taskbar icon that has been destroyed: its actor is gone by then.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { SourceTextModule, SyntheticModule } from 'node:vm'

async function loadModule(path, imports) {
  const module = new SourceTextModule(
    await readFile(new URL(path, import.meta.url), 'utf8'),
  )
  await module.link((specifier) => {
    const exports = imports[specifier] || { default: {} }
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports))
        this.setExport(name, value)
    })
  })
  await module.evaluate()
  return module.namespace
}

const idles = new Map()
let nextId = 1
const empty = {}

const { TaskbarAppIcon } = await loadModule('../src/appIcons.js', {
  'gi://GLib': {
    default: {
      PRIORITY_LOW: 300,
      SOURCE_REMOVE: false,
      idle_add: (priority, callback) => {
        idles.set(nextId, callback)
        return nextId++
      },
      source_remove: (id) => idles.delete(id),
    },
  },
  'gi://GObject': { default: { registerClass: (...args) => args.at(-1) } },
  'gi://Mtk': { default: { Rectangle: class {} } },
  'resource:///org/gnome/shell/ui/appDisplay.js': {
    AppIcon: class {
      _onDestroy() {}
    },
  },
  'resource:///org/gnome/shell/ui/appMenu.js': { AppMenu: class {} },
  'resource:///org/gnome/shell/ui/popupMenu.js': { PopupMenu: class {} },
  'resource:///org/gnome/shell/misc/signals.js': { EventEmitter: class {} },
  'resource:///org/gnome/shell/extensions/extension.js': {
    gettext: (text) => text,
    ngettext: (text) => text,
  },
  './contextMenu.js': { parseEntries: () => [] },
  './intellihide.js': { Hold: {} },
  './utils.js': empty,
  './taskbar.js': empty,
  './extension.js': {
    SETTINGS: {},
    DESKTOPSETTINGS: {},
    DTP_EXTENSION: {},
    EXTENSION_PATH: '',
    TERMINALSETTINGS: {},
    tracker: {},
  },
})

// A taskbar icon on the stage. Clutter keeps an actor on the stage until the
// end of its destruction, after the destroy handlers have run; from then on
// every call on it is an error.
function makeIcon() {
  idles.clear()
  const stub = { destroy() {} }
  const geometries = []
  const icon = Object.assign(Object.create(TaskbarAppIcon.prototype), {
    disposed: false,
    window: { set_icon_geometry: (rect) => geometries.push(rect) },
    _timeoutsHandler: stub,
    _signalsHandler: stub,
    _previewMenu: { closeFor() {} },
    get_stage() {
      assert.ok(!this.disposed, 'call on a destroyed icon')
      return {}
    },
    get_transformed_position() {
      assert.ok(!this.disposed, 'call on a destroyed icon')
      return [1, 2]
    },
    get_transformed_size() {
      assert.ok(!this.disposed, 'call on a destroyed icon')
      return [3, 4]
    },
  })
  return { icon, geometries }
}

function runIdles() {
  for (const [id, callback] of [...idles]) {
    idles.delete(id)
    callback()
  }
}

test('an update sets the icon geometry of the window on idle', () => {
  const { icon, geometries } = makeIcon()
  icon.updateIcon()
  icon.updateIcon()
  assert.equal(idles.size, 1)
  runIdles()
  assert.equal(geometries.length, 1)
  icon.updateIcon()
  assert.equal(idles.size, 1)
})

test('destroying an icon cancels its pending update', () => {
  const { icon, geometries } = makeIcon()
  icon.updateIcon()
  icon._onDestroy()
  icon.disposed = true
  runIdles()
  assert.equal(geometries.length, 0)
})

test('an update requested during destruction never runs', () => {
  // resetAppIcons() destroys items directly, and the taskbar updates all
  // icons still in its box, for example when its scroll size changes.
  const { icon, geometries } = makeIcon()
  icon._onDestroy()
  icon.updateIcon() // still on the stage: the destruction has not finished
  icon.disposed = true
  runIdles()
  assert.equal(geometries.length, 0)
})
