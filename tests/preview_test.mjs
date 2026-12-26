// Run with: node --experimental-vm-modules --test tests/preview_test.mjs
// The window previews of an app stay open while the icon of another app goes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadModule } from './helpers.mjs'

const timers = new Map()

const { PreviewMenu } = await loadModule('../src/windowPreview.js', {
  'gi://GObject': { default: { registerClass: (...args) => args.at(-1) } },
  'gi://St': { default: { Widget: class {} } },
  './extension.js': {
    SETTINGS: { get_int: () => 400 },
    DESKTOPSETTINGS: {},
  },
  './utils.js': { stopAnimations() {}, getrgbaColor: () => '' },
})

function makeMenu() {
  timers.clear()
  const menu = Object.create(PreviewMenu.prototype)
  return Object.assign(menu, {
    currentAppIcon: null,
    _requestedAppIcon: null,
    opened: false,
    _timeoutsHandler: {
      add: ([name, , callback]) => timers.set(name, callback),
      remove: (name) => timers.delete(name),
    },
    _removeFocus() {},
    _endPeek() {},
    _setReactive() {},
    _animateOpenOrClose() {},
    _refreshGlobals() {},
    set_height() {},
    menu: { set_style() {} },
    show() {},
    panel: { dynamicTransparency: {} },
    _mergeWindows() {},
    _updatePosition() {},
    _setOpenedState(opened) {
      this.opened = opened
    },
    _resetHiddenState() {
      this.opened = false
    },
  })
}

function runTimers() {
  for (const [name, callback] of [...timers]) {
    timers.delete(name)
    callback()
  }
}

test('the previews of an app close when its icon goes', () => {
  const [mail] = [{}]
  const menu = makeMenu()
  menu.requestOpen(mail)
  runTimers()
  assert.ok(menu.opened)
  menu.closeFor(mail)
  assert.equal(menu.opened, false)
  assert.equal(menu.currentAppIcon, null)
})

test('they stay when the icon of another app goes', () => {
  const [mail, files] = [{}, {}]
  const menu = makeMenu()
  menu.requestOpen(mail)
  runTimers()
  menu.closeFor(files)
  assert.ok(menu.opened)
  assert.ok(menu.currentAppIcon === mail)
})

test('previews never open for an icon that has gone', () => {
  const [mail] = [{}]
  const menu = makeMenu()
  menu.requestOpen(mail)
  menu.closeFor(mail)
  runTimers()
  assert.equal(menu.opened, false)
  assert.equal(menu.currentAppIcon, null)
})

test('previews that are about to open still open when another icon goes', () => {
  const [mail, files] = [{}, {}]
  const menu = makeMenu()
  menu.requestOpen(mail)
  menu.closeFor(files)
  runTimers()
  assert.ok(menu.currentAppIcon === mail)
})

test('an icon that was asked for before does not close the current previews', () => {
  const [mail, files] = [{}, {}]
  const menu = makeMenu()
  menu.requestOpen(files)
  runTimers()
  // a keyboard shortcut opens previews without a request
  menu.open(mail, true)
  menu.closeFor(files)
  assert.ok(menu.currentAppIcon === mail)

  menu.requestOpen(files)
  menu.requestClose()
  menu.closeFor(files)
  assert.ok(menu.currentAppIcon === mail)
})
