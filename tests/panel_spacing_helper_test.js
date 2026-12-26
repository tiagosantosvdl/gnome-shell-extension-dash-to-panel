// Checks shared/panelSpacing.js against Dash to Panel's real compiled schema.
// Run from the repository root with memory-backed settings:
//   GSETTINGS_BACKEND=memory gjs -m tests/panel_spacing_helper_test.js
import Gio from 'gi://Gio'
import GLib from 'gi://GLib'

import {
  DASH_TO_PANEL_UUID,
  MANAGED_CLASS,
  PanelSpacing,
  applySpacing,
  isInVerticalPanel,
} from '../shared/panelSpacing.js'

function equal(actual, expected, message) {
  if (actual !== expected)
    throw new Error(`${message}: expected ${expected}, got ${actual}`)
}

// A copy of the extension directory with the schema compiled, as installed.
const root = GLib.dir_make_tmp('dtp-spacing-XXXXXX')
const schemaDir = GLib.build_filenamev([root, 'schemas'])
GLib.mkdir_with_parents(schemaDir, 0o755)
const xml = 'org.gnome.shell.extensions.dash-to-panel.gschema.xml'
Gio.File.new_for_path(`schemas/${xml}`).copy(
  Gio.File.new_for_path(`${schemaDir}/${xml}`),
  Gio.FileCopyFlags.NONE,
  null,
  null,
)
const [, , , status] = GLib.spawn_sync(
  null,
  ['glib-compile-schemas', '--strict', schemaDir],
  null,
  GLib.SpawnFlags.SEARCH_PATH,
  null,
)
equal(status, 0, 'schema compiles')

class Manager {
  constructor() {
    this.extensions = {}
    this.handlers = new Map()
    this.nextId = 1
  }
  lookup(uuid) {
    return this.extensions[uuid]
  }
  connect(signal, fn) {
    const id = this.nextId++
    this.handlers.set(id, fn)
    return id
  }
  disconnect(id) {
    this.handlers.delete(id)
  }
  setState(uuid, state, dir = root) {
    this.extensions[uuid] = { uuid, state, dir: Gio.File.new_for_path(dir) }
    for (const fn of this.handlers.values()) fn(this, this.extensions[uuid])
  }
}

const manager = new Manager()
let changes = 0
const spacing = new PanelSpacing(manager, () => changes++)

equal(spacing.padding, null, 'Dash to Panel not installed')

manager.setState(DASH_TO_PANEL_UUID, 2) // INACTIVE
equal(spacing.padding, null, 'Dash to Panel disabled')
equal(changes, 1, 'state change notifies')

manager.setState('other@example.com', 1)
equal(changes, 1, 'other extensions are ignored')

manager.setState(DASH_TO_PANEL_UUID, 1) // ACTIVE
equal(spacing.padding, null, 'theme default (-1) uses own styles')

// The extension reads the same settings Dash to Panel writes.
const source = Gio.SettingsSchemaSource.new_from_directory(
  schemaDir,
  Gio.SettingsSchemaSource.get_default(),
  false,
)
const dtpSettings = new Gio.Settings({
  settings_schema: source.lookup('org.gnome.shell.extensions.dash-to-panel', true),
})
const before = changes
dtpSettings.set_int('status-icon-padding', 4)
equal(spacing.padding, 4, 'padding follows Dash to Panel')
equal(changes, before + 1, 'setting change notifies')

dtpSettings.set_int('status-icon-padding', 0)
equal(spacing.padding, 0, 'zero padding is a valid spacing')

manager.setState(DASH_TO_PANEL_UUID, 2)
equal(spacing.padding, null, 'disabled again uses own styles')

// A directory without the schema (and no system copy) means own styles.
const other = new PanelSpacing(manager, () => {})
manager.setState(DASH_TO_PANEL_UUID, 1, GLib.get_tmp_dir())
equal(other.padding, null, 'missing schema uses own styles')
other.destroy()

spacing.destroy()
equal(manager.handlers.size, 0, 'destroy disconnects')
dtpSettings.set_int('status-icon-padding', 6)
// 4, 0, disabled, re-enabled from another directory; none after destroy
equal(changes, before + 4, 'no notifications after destroy')

class Actor {
  constructor(style = null, classes = [], parent = null) {
    this.style = style
    this.classes = classes
    this.parent = parent
    this.visible = true
  }
  get_style() {
    return this.style
  }
  set_style(style) {
    this.style = style
  }
  get_parent() {
    return this.parent
  }
  has_style_class_name(name) {
    return this.classes.includes(name)
  }
}

const icon = new Actor('color: red;')
const label = new Actor()
const box = new Actor()
applySpacing({ items: [icon, label], boxes: [box] }, 3)
equal(icon.style, 'color: red;padding: 0; margin: 0 3px 0 3px;', 'item keeps its own inline style')
equal(label.style, 'padding: 0; margin: 0 3px 0 3px;', 'item padding')
equal(box.style, 'spacing: 0;', 'box spacing')

// An icon and its readout are half the item gap apart (odd: 1 + 2 = 3).
const pair = { items: [icon, label], boxes: [box], pairs: [[icon, label]] }
applySpacing(pair, 3)
equal(icon.style, 'color: red;padding: 0; margin: 0 1px 0 3px;', 'icon end towards its readout')
equal(label.style, 'padding: 0; margin: 0 3px 0 2px;', 'readout start towards its icon')
applySpacing(pair, 4)
equal(icon.style, 'color: red;padding: 0; margin: 0 2px 0 4px;', 'even padding splits evenly')
label.visible = false
applySpacing(pair, 4)
equal(icon.style, 'color: red;padding: 0; margin: 0 4px 0 4px;', 'hidden readout: full item padding')
label.visible = true
applySpacing(pair, 1, true)
equal(icon.style, 'color: red;padding: 0; margin: 1px 0 0px 0;', 'vertical pair')
equal(label.style, 'padding: 0; margin: 1px 0 1px 0;', 'vertical readout')
applySpacing(pair, null)
equal(icon.style, 'color: red;', 'original style restored')
equal(label.style, null, 'no style restored')
equal(box.style, null, 'box restored')

const panel = new Actor(null, ['dashtopanelMainPanel', 'vertical'])
equal(isInVerticalPanel(new Actor(null, [], new Actor(null, [], panel))), true, 'vertical panel')
panel.classes = ['dashtopanelMainPanel', 'horizontal']
equal(isInVerticalPanel(new Actor(null, [], panel)), false, 'horizontal panel')
equal(isInVerticalPanel(new Actor()), false, 'not in a panel')
equal(MANAGED_CLASS, 'dtp-spacing-managed', 'marker class')

print('Panel spacing helper checks passed')
