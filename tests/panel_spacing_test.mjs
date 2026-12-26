// Run with: node --experimental-vm-modules --test tests/panel_spacing_test.mjs
// Loads the real src/panelStyle.js with mocked St actors and settings.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { SourceTextModule, SyntheticModule } from 'node:vm'

// GJS provides String.prototype.format; Node does not.
String.prototype.format = function (...args) {
  let i = 0
  return this.replace(/%d|%s/g, () => String(args[i++]))
}

class Actor {
  constructor(classes = '', style = null) {
    this.classes = new Set(classes.split(' ').filter(Boolean))
    this.style = style
    this.children = []
    this.parent = null
    this._visible = true
    this.handlers = []
    this.refreshes = 0
  }
  get visible() {
    return this._visible
  }
  set visible(value) {
    this._visible = value
    this.emit('notify::visible')
  }
  get_next_sibling() {
    const siblings = this.parent?.children ?? []
    return siblings[siblings.indexOf(this) + 1] ?? null
  }
  get_previous_sibling() {
    const siblings = this.parent?.children ?? []
    return siblings[siblings.indexOf(this) - 1] ?? null
  }
  has_style_class_name(name) {
    return this.classes.has(name)
  }
  add_style_class_name(name) {
    this.classes.add(name)
  }
  get_style() {
    return this.style
  }
  set_style(style) {
    const changed = this.style !== style
    this.style = style
    if (changed) this.emit('notify::style')
  }
  get_parent() {
    return this.parent
  }
  get_children() {
    return [...this.children]
  }
  get_n_children() {
    return this.children.length
  }
  add_child(child) {
    this.insert_child_at_index(child, this.children.length)
  }
  insert_child_at_index(child, index) {
    child.parent = this
    this.children.splice(index, 0, child)
    this.emit('child-added', child)
  }
  remove_child(child) {
    this.children.splice(this.children.indexOf(child), 1)
    child.parent = null
    child.refreshes++
    this.emit('child-removed', child)
  }
  connectObject(...args) {
    const tracker = args.pop()
    for (let i = 0; i < args.length; i += 2)
      this.handlers.push({ signal: args[i], fn: args[i + 1], tracker })
  }
  disconnectObject(tracker) {
    this.handlers = this.handlers.filter((h) => h.tracker !== tracker)
  }
  emit(signal, ...args) {
    for (const h of [...this.handlers])
      if (h.signal === signal) h.fn(this, ...args)
  }
}
class Widget extends Actor {}
class BoxLayout extends Actor {}
class Icon extends Actor {}
class Label extends Actor {}

const settings = {}
const extensionModule = {
  SETTINGS: {
    get_int: (key) => settings[key],
    connect: () => 0,
    disconnect: () => {},
  },
}

async function loadModule(path, imports) {
  const module = new SourceTextModule(
    await readFile(new URL(path, import.meta.url), 'utf8'),
  )
  await module.link((specifier) => {
    const exports = imports[specifier]
    if (!exports) throw new Error(`unexpected import ${specifier}`)
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports))
        this.setExport(name, value)
    })
  })
  await module.evaluate()
  return module.namespace
}

const { PanelStyle, SPACING_MANAGED_CLASS } = await loadModule(
  '../src/panelStyle.js',
  {
    'gi://St': { default: { Icon, Label, BoxLayout, Widget } },
    './utils.js': {
      getSystemMenuInfo: () => ({ name: 'quickSettings' }),
      skipUnchanged: (settings, key, callback) => callback,
    },
    './extension.js': extensionModule,
  },
)

function button(...children) {
  const container = new Widget('container')
  const panelButton = new Widget('panel-button')
  container.add_child(panelButton)
  for (const child of children) panelButton.add_child(child)
  return { container, panelButton }
}

// A panel shaped like GNOME 50 with Dash to Panel: Freon-like button in the
// right box, quick settings and date menu moved to the panel, the workspace
// indicator in its own box.
function makePanel(vertical = false) {
  const p = {}
  p.rightBox = new BoxLayout()
  p.centerBox = new BoxLayout()
  p.leftBox = new BoxLayout()
  p.workspaceBox = new BoxLayout()

  p.appIcon = new Icon('', 'color: red;')
  p.appButton = button(p.appIcon)
  p.rightBox.add_child(p.appButton.container)

  p.managedLabel = new Label()
  p.managedBox = new BoxLayout(SPACING_MANAGED_CLASS)
  p.managedBox.add_child(p.managedLabel)
  p.managedButton = button(p.managedBox)
  p.rightBox.add_child(p.managedButton.container)

  p.wifi = new Icon('system-status-icon')
  p.batteryIcon = new Icon('system-status-icon')
  p.batteryLabel = new Label()
  p.system = new BoxLayout('panel-status-indicators-box')
  p.system.add_child(p.batteryIcon)
  p.system.add_child(p.batteryLabel)
  p.indicators = new BoxLayout('panel-status-indicators-box')
  p.indicators.add_child(p.wifi)
  p.indicators.add_child(p.system)
  p.quickSettings = button(p.indicators)

  p.clock = new Label('clock')
  p.bell = new Icon('messages-indicator')
  p.clockBox = new BoxLayout('clock-display-box')
  p.clockBox.add_child(p.clock)
  p.clockBox.add_child(p.bell)
  p.dateMenu = button(p.clockBox)

  p.workspaceLabel = new Label()
  p.workspaceThumbs = new BoxLayout()
  p.workspaceThumbs.add_child(p.workspaceLabel)
  p.workspace = button(p.workspaceThumbs)
  p.workspaceBox.add_child(p.workspace.container)

  p.panel = {
    geom: { vertical },
    _rightBox: p.rightBox,
    _centerBox: p.centerBox,
    _leftBox: p.leftBox,
    _workspaceSelectorBox: p.workspaceBox,
    statusArea: {
      quickSettings: { container: p.quickSettings.container },
      dateMenu: { container: p.dateMenu.container },
    },
  }
  return p
}

function enable(values, vertical = false) {
  Object.assign(
    settings,
    {
      'tray-size': 0,
      'leftbox-size': 0,
      'tray-padding': -1,
      'leftbox-padding': -1,
      'status-icon-padding': -1,
    },
    values,
  )
  const p = makePanel(vertical)
  p.style = new PanelStyle()
  p.style.enable(p.panel)
  return p
}

// [start, end] spacing of an item: a margin (it is applied by the widget
// itself, so icons that draw over their whole allocation cannot ignore it),
// with the padding cleared.
function paddings(actor, vertical = false) {
  assert.match(actor.style ?? '', /padding: 0(?:px)?;/, `padding of ${actor.style}`)
  const all = [...actor.style.matchAll(/margin: (\d+)(?:px)? (\d+)(?:px)? (\d+)(?:px)? (\d+)(?:px)?/g)]
  assert.ok(all.length, `margin of ${actor.style}`)
  const [, top, right, bottom, left] = all.at(-1).map(Number)
  if (vertical) {
    assert.equal(left + right, 0)
    return [top, bottom]
  }
  assert.equal(top + bottom, 0)
  return [left, right]
}

test('item spacing pads every icon and readout, with equal gaps and no button padding', () => {
  const p = enable({ 'status-icon-padding': 4, 'tray-padding': 8 })

  for (const leaf of [p.appIcon, p.wifi, p.clock, p.bell])
    assert.deepEqual(paddings(leaf), [4, 4], `leaf style: ${leaf.style}`)
  // an icon and its readout are half the item gap apart
  assert.deepEqual(paddings(p.batteryIcon), [4, 2])
  assert.deepEqual(paddings(p.batteryLabel), [2, 4])
  for (const box of [p.indicators, p.system, p.clockBox])
    assert.match(box.style, /spacing: 0/)
  for (const b of [p.appButton, p.quickSettings, p.dateMenu]) {
    assert.match(b.panelButton.style, /-natural-hpadding: 0px; -minimum-hpadding: 0px/)
    assert.doesNotMatch(b.panelButton.style, /8px/, 'tray padding is ignored')
  }
  // the original inline style of an item is kept
  assert.match(p.appIcon.style, /color: red;/)
})

test('the workspace indicator button gets half the gap and its content is untouched', () => {
  const p = enable({ 'status-icon-padding': 4 })

  assert.match(p.workspace.panelButton.style, /-natural-hpadding: 4px; -minimum-hpadding: 4px/)
  assert.equal(p.workspaceLabel.style, null)
  assert.equal(p.workspaceThumbs.style, null)
})

test('actors marked as managed and their descendants are never styled', () => {
  const p = enable({ 'status-icon-padding': 4 })

  assert.equal(p.managedBox.style, null)
  assert.equal(p.managedLabel.style, null)

  const late = new BoxLayout(SPACING_MANAGED_CLASS)
  const lateIcon = new Icon('system-status-icon')
  late.add_child(lateIcon)
  p.indicators.insert_child_at_index(late, 0)
  assert.equal(late.style, null)
  assert.equal(lateIcon.style, null)
})

test('indicators added later at any depth are styled', () => {
  const p = enable({ 'status-icon-padding': 2 })

  const indicator = new BoxLayout('panel-status-indicators-box')
  const icon = new Icon('system-status-icon')
  const label = new Label()
  indicator.add_child(icon)
  indicator.add_child(label)
  p.indicators.insert_child_at_index(indicator, 1)

  assert.deepEqual(paddings(icon), [2, 1])
  assert.deepEqual(paddings(label), [1, 2])
  assert.match(indicator.style, /spacing: 0/)

  // content added inside an already styled indicator
  const weather = new Label()
  p.clockBox.insert_child_at_index(weather, 0)
  assert.deepEqual(paddings(weather), [2, 2])
})

test('an icon and its readout pair only while both are shown and adjacent', () => {
  const p = enable({ 'status-icon-padding': 3 })

  // odd paddings split as evenly as whole pixels allow
  assert.deepEqual(paddings(p.batteryIcon), [3, 1])
  assert.deepEqual(paddings(p.batteryLabel), [2, 3])

  p.batteryLabel.visible = false
  assert.deepEqual(paddings(p.batteryIcon), [3, 3], 'percentage hidden')
  p.batteryLabel.visible = true
  assert.deepEqual(paddings(p.batteryIcon), [3, 1], 'percentage shown again')

  // a readout added after an icon pairs with it; removing it unpairs
  const timer = new Label()
  p.indicators.insert_child_at_index(timer, 1)
  assert.deepEqual(paddings(p.wifi), [3, 1])
  assert.deepEqual(paddings(timer), [2, 3])
  p.indicators.remove_child(timer)
  assert.deepEqual(paddings(p.wifi), [3, 3])

  // a label not right after an icon, and the clock, keep the item gap
  assert.deepEqual(paddings(p.clock), [3, 3])
})

test('the workspace indicator moved out of the right box loses item padding', () => {
  const p = enable({ 'status-icon-padding': 4 })

  const name = new Label()
  const moved = button(name)
  p.rightBox.add_child(moved.container)
  assert.deepEqual(paddings(name), [4, 4])

  p.rightBox.remove_child(moved.container)
  p.workspaceBox.add_child(moved.container)
  assert.equal(name.style, null)
  assert.match(moved.panelButton.style, /-natural-hpadding: 4px/)

  // its inner containers now follow the workspace rules too
  const extra = new Label()
  moved.panelButton.add_child(extra)
  assert.equal(extra.style, null)
})

test('vertical panels pad items on top and bottom', () => {
  const p = enable({ 'status-icon-padding': 3 }, true)

  assert.deepEqual(paddings(p.batteryIcon, true), [3, 1])
  assert.deepEqual(paddings(p.batteryLabel, true), [2, 3])
  assert.deepEqual(paddings(p.clock, true), [3, 3])
})

test('without item spacing the tray padding applies and readouts are untouched', () => {
  const p = enable({ 'status-icon-padding': -1, 'tray-padding': 6 })

  assert.match(p.quickSettings.panelButton.style, /-natural-hpadding: 6px/)
  assert.match(p.workspace.panelButton.style, /-natural-hpadding: 6px/)
  assert.equal(p.batteryLabel.style, null)
  assert.equal(p.batteryIcon.style, null)
  assert.equal(p.indicators.style, null)
})

test('disabling restores every original style and stops watching', () => {
  const p = enable({ 'status-icon-padding': 4, 'tray-size': 14 })

  p.style.disable()

  assert.equal(p.appIcon.style, 'color: red;')
  for (const actor of [
    p.wifi, p.batteryLabel, p.indicators, p.clock, p.clockBox,
    p.appButton.panelButton, p.workspace.panelButton, p.rightBox,
  ])
    assert.equal(actor.style, null)

  const late = new Icon()
  p.indicators.add_child(late)
  assert.equal(late.style, null)
  for (const actor of [p.rightBox, p.indicators, p.clockBox, p.batteryLabel])
    assert.equal(actor.handlers.length, 0)
})

test('changing the setting replaces the previous styles', () => {
  const p = enable({ 'status-icon-padding': 4 })

  settings['status-icon-padding'] = -1
  settings['tray-padding'] = 2
  p.style._removeStyles()
  p.style._applyStyles()

  assert.equal(p.batteryLabel.style, null)
  assert.equal(p.indicators.style, null)
  assert.match(p.quickSettings.panelButton.style, /-natural-hpadding: 2px/)
})

test('overrides win over the inline style of the indicator itself', () => {
  const p = enable({ 'status-icon-padding': 4 })
  const icon = new Icon('system-status-icon', 'padding: 0')
  p.indicators.add_child(icon)

  // AppIndicator icons carry 'padding: 0'; ours must come after it
  assert.deepEqual(paddings(icon), [4, 4])
  assert.match(icon.style, /^padding: 0; margin: 0 4px 0 4px; padding: 0;$/)
})

test('an indicator replacing its inline style later keeps the spacing', () => {
  const p = enable({ 'status-icon-padding': 4 })
  const icon = new Icon('system-status-icon', 'padding: 0')
  p.indicators.add_child(icon)

  icon.set_style('padding: 0; icon-size: 0')
  assert.deepEqual(paddings(icon), [4, 4])
  assert.match(icon.style, /icon-size: 0/)

  const button = p.appButton.panelButton
  const refreshes = button.refreshes
  button.set_style('-natural-hpadding: 10px')
  assert.match(button.style, /-natural-hpadding: 10px; -natural-hpadding: 0px; -minimum-hpadding: 0px/)
  assert.equal(button.refreshes, refreshes + 1)

  // restoring puts back the latest inline style the indicator set
  p.style.disable()
  assert.equal(icon.style, 'padding: 0; icon-size: 0')
  assert.equal(button.style, '-natural-hpadding: 10px')
  icon.set_style('padding: 1px')
  assert.equal(icon.style, 'padding: 1px')
})
