// Run with: node --experimental-vm-modules --test tests/show_desktop_test.mjs
// Pointing at the Show Desktop button hides the windows. They are visible again
// when the pointer leaves, and when the panel goes.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anything, loadModule } from './helpers.mjs'

const { Panel } = await loadModule('../src/panel.js', {
  'gi://GObject': { default: { registerClass: (...args) => args.at(-1) } },
  'gi://St': { default: { Widget: class {} } },
  './extension.js': {
    SETTINGS: { get_int: () => 300 },
    DESKTOPSETTINGS: {},
    PERSISTENTSTORAGE: {},
    tracker: {},
  },
  './utils.js': {
    animateWindowOpacity: (actor, { opacity, time }) =>
      Object.assign(actor, { opacity, time }),
    getSystemMenuInfo: () => ({ name: 'quickSettings' }),
  },
})

function makePanel() {
  const actors = [{ opacity: 255 }, { opacity: 255 }]
  const windows = actors.map((actor, i) => ({
    get_compositor_private: () => actor,
    is_on_all_workspaces: () => i === 1,
  }))
  // a window that is just closing has no actor any more
  windows.push({ get_compositor_private: () => null, is_on_all_workspaces: () => false })
  const panel = Object.assign(Object.create(Panel.prototype), {
    _hiddenDesktopWorkspace: { active: true, list_windows: () => windows },
  })
  panel._toggleWorkspaceWindows(true, panel._hiddenDesktopWorkspace)
  assert.ok(actors.every((actor) => actor.opacity === 0))
  return { panel, actors }
}

test('the windows come back when the pointer leaves', () => {
  const { panel, actors } = makePanel()
  panel._showHiddenDesktopWindows()
  assert.ok(actors.every((actor) => actor.opacity === 255 && actor.time === 0.3))
  actors[0].opacity = 100
  panel._showHiddenDesktopWindows()
  assert.equal(actors[0].opacity, 100)
})

test('after a workspace switch, only windows on all workspaces come back', () => {
  const { panel, actors } = makePanel()
  panel._hiddenDesktopWorkspace.active = false
  panel._showHiddenDesktopWindows()
  // the first one belongs to the workspace that is not shown any more
  assert.equal(actors.map((actor) => actor.opacity).join(), '0,255')
})

function disable(panel) {
  const button = () => ({
    disconnected: 0,
    disconnect() {
      this.disconnected++
    },
  })
  const buttons = [button(), button(), button(), button()]
  Object.assign(panel, {
    _unmappedButtons: [...buttons],
    isStandalone: true,
    statusArea: {},
    ...Object.fromEntries(
      [
        'panelStyle', '_timeoutsHandler', '_signalsHandler', 'panel', 'taskbar',
        'dynamicTransparency', 'showAppsIconWrapper', 'menuManager',
        '_injectionManager', '_centerBox', '_rightBox', '_leftBox',
        '_workspaceSelectorBox',
      ].map((name) => [name, anything]),
    ),
  })
  for (const method of [
    '_setPanelBoxStyle', '_maybeSetDockCss', '_setVertical',
    '_removePanelMenu', '_restoreWorkspaceSelector',
  ])
    panel[method] = () => {}
  Panel.prototype.disable.call(panel)
  return buttons
}

test('the windows come back at once when the panel goes', () => {
  const { panel, actors } = makePanel()
  const buttons = disable(panel)
  assert.ok(actors.every((actor) => actor.opacity === 255 && actor.time === 0))

  // and no hidden button keeps calling the panel
  assert.deepEqual(buttons.map((button) => button.disconnected), [2, 2, 2, 2])
})
