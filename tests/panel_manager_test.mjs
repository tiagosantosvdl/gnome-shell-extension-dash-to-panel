// Run with: node --experimental-vm-modules --test tests/panel_manager_test.mjs
// What the panel manager changes in GNOME Shell: hot corners, looking glass,
// menus, the overview of one app. All of it works for a monitor without a
// panel, and is undone when the extension is disabled.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anything, EventEmitter, loadModule, tick, Timers } from './helpers.mjs'

const Side = { TOP: 0, RIGHT: 1, BOTTOM: 2, LEFT: 3 }
const STOCK_PANEL_HEIGHT = 32
const MONITORS = [
  { index: 0, x: 0, y: 0, width: 1920, height: 1080 },
  { index: 1, x: 1920, y: 0, width: 1920, height: 1080 },
]

class Settings extends EventEmitter {
  constructor(values) {
    super()
    this.values = values
  }
  get_boolean(key) {
    return !!this.values[key]
  }
  get_string() {
    return ''
  }
}

// Shell objects of which the extension replaces the methods.
class HotCorner {
  setBarrierSize(size) {
    this.size = size
  }
  destroy() {}
}
class BoxPointer {}

async function load({
  values = {},
  position = Side.BOTTOM,
  panelMonitors = [0],
  outerSize = 48,
} = {}) {
  const timers = new Timers()
  const monitorManager = new EventEmitter()
  const windows = []
  const state = {
    timers,
    monitorManager,
    windows,
    settings: new Settings(values),
    sessionMode: { currentMode: 'user', hasWorkspaces: true },
    monitorsRead: [],
    resets: 0,
    margins: 0,
    unredirectFor: [],
  }
  class Workspace {
    _isMyWindow() {
      return 'original'
    }
  }
  class LookingGlass {
    _resize() {
      this.height = 700
    }
    open() {}
  }
  Object.assign(state, { Workspace, LookingGlass })
  state.overview = Object.assign(new EventEmitter(), {
    _shown: false,
    show() {
      this._shown = true
    },
    _overview: { _controls: { _workspacesDisplay: { _workspacesViews: [] }, dash: anything } },
  })
  state.layoutManager = {
    monitors: MONITORS,
    primaryMonitor: MONITORS[0],
    primaryIndex: 0,
    hotCorners: [],
    panelBox: { height: STOCK_PANEL_HEIGHT, set_position() {}, set_size() {} },
    _interfaceSettings: new Settings({ 'enable-hot-corners': true }),
    _updatePanelBarrier() {},
    _updateHotCorners() {},
    _untrackActor() {},
    removeChrome() {},
    emit() {},
    findMonitorForActor: () => MONITORS[state.actorMonitor ?? 0],
  }
  globalThis.global = {
    dashToPanel: { panels: [], emit() {} },
    settings: { list_keys: () => [] },
    display: { focus_window: null },
  }

  const { PanelManager, IconAnimator } = await loadModule('../src/panelManager.js', {
    'gi://GLib': { default: timers.GLib },
    'gi://St': { default: { Side, Bin: class {} } },
    'gi://Clutter': {
      default: {
        Timeline: class extends EventEmitter {
          starts = []
          constructor(params) {
            super()
            Object.assign(this, { delay: 0 }, params)
          }
          // like Clutter: nothing happens while it plays or waits for its delay
          start() {
            if (this.running || this.waiting) return
            this.starts.push(this.delay)
            this[this.delay ? 'waiting' : 'running'] = true
          }
          stop() {
            this.running = this.waiting = false
          }
          // it has stopped before it tells that it is completed
          complete() {
            this.stop()
            this.emit('completed')
          }
          get_progress() {
            return this.progress
          }
        },
      },
    },
    'resource:///org/gnome/shell/ui/main.js': {
      sessionMode: state.sessionMode,
      layoutManager: state.layoutManager,
      overview: state.overview,
      messageTray: { _bannerBin: {} },
      panel: {
        statusArea: { activities: { get_first_child: () => null } },
      },
    },
    'resource:///org/gnome/shell/ui/layout.js': {
      HotCorner,
      LayoutManager: class {},
    },
    'resource:///org/gnome/shell/ui/boxpointer.js': { BoxPointer },
    'resource:///org/gnome/shell/ui/lookingGlass.js': { LookingGlass },
    'resource:///org/gnome/shell/ui/appDisplay.js': {
      AppIcon: class {
        _removeMenuTimeout() {}
      },
    },
    'resource:///org/gnome/shell/ui/workspace.js': { Workspace },
    'resource:///org/gnome/shell/extensions/extension.js': {
      InjectionManager: class {
        overrideMethod() {}
        clear() {}
      },
    },
    './overview.js': {
      Overview: class {
        enable() {}
        disable() {}
      },
    },
    './proximity.js': {
      ProximityManager: class {
        destroy() {}
      },
    },
    './panel.js': { panelBoxes: [] },
    './intellihide.js': {
      updateDisplayUnredirect: (panels) => state.unredirectFor.push(panels),
    },
    './notificationsMonitor.js': {
      NotificationsMonitor: class {
        destroy() {}
      },
    },
    './desktopIconsIntegration.js': {
      DesktopIconsUsableAreaClass: class {
        resetMargins() {
          state.margins++
        }
        setMargins() {}
        destroy() {}
      },
    },
    './panelSettings.js': {
      getPrimaryIndex: () => panelMonitors[0],
      clearCache() {},
      setMonitorsInfo: () =>
        new Promise((resolve) => state.monitorsRead.push(resolve)),
    },
    './extension.js': {
      SETTINGS: state.settings,
      DTP_EXTENSION: {},
      tracker: { get_window_app: (window) => window.app },
    },
    './utils.js': {
      find: (array, predicate) => array.find(predicate),
      GlobalSignalsHandler: class {
        labels = {}
        add(...items) {
          this.addWithLabel('generic', ...items)
        }
        addWithLabel(label, ...items) {
          this.labels[label] ??= []
          for (const [object, signals, callback] of items)
            for (const signal of [].concat(signals))
              if (object?.connect)
                this.labels[label].push([object, object.connect(signal, callback)])
        }
        removeWithLabel(label) {
          for (const [object, id] of this.labels[label] ?? []) object.disconnect(id)
          delete this.labels[label]
        }
        hasLabel(label) {
          return !!this.labels[label]
        }
        destroy() {
          for (const label in this.labels) this.removeWithLabel(label)
        }
      },
      DisplayWrapper: { getMonitorManager: () => monitorManager },
      getOverviewWorkspaces: () => [],
      getCurrentWorkspace: () => ({ list_windows: () => windows }),
      animateWindowOpacity: () => {},
      addChrome() {},
    },
  })

  class TestManager extends PanelManager {
    _createPanel(monitor, isStandalone) {
      return {
        monitor,
        isStandalone: true,
        geom: {
          position,
          vertical: position == Side.LEFT || position == Side.RIGHT,
          innerSize: 40,
          outerSize,
          // the real panel has a value here only when the top bar is kept
          gsTopPanelHeight: values['stockgs-keep-top-panel'] ? STOCK_PANEL_HEIGHT : 0,
        },
        panelBox: { height: 0, get_children: () => [], destroy() {} },
        taskbar: { iconAnimator: { pause() {} } },
        updateElementPositions() {},
        disable() {},
      }
    }
    _setKeyBindings() {}
    setFocusedMonitor() {}
    _reset() {
      state.resets++
    }
  }
  state.IconAnimator = IconAnimator
  state.manager = new TestManager()
  return state
}

test('a hot corner works with a panel at every side', async () => {
  for (const position of Object.values(Side)) {
    const { manager, layoutManager } = await load({ position })
    manager.enable()
    const [corner] = layoutManager.hotCorners
    assert.ok(corner.size > 0, `side ${position}`)
    assert.ok(corner.size <= STOCK_PANEL_HEIGHT)

    // the Shell passes the height of the panel box, which can be the monitor's
    corner.setBarrierSize(1080)
    assert.equal(corner.size, STOCK_PANEL_HEIGHT)
    corner.setBarrierSize(0)
    assert.equal(corner.size, 0)
  }
})

test('monitors without a panel have hot corners too', async () => {
  const state = await load({ panelMonitors: [1] })
  state.manager.enable()
  // the Shell runs this in the middle of its own handling of new monitors
  state.layoutManager._updateHotCorners()
  assert.equal(state.layoutManager.hotCorners.length, 2)
  assert.equal(state.layoutManager.hotCorners[0].size, STOCK_PANEL_HEIGHT)
})

test('the looking glass opens on a monitor without a panel', async () => {
  for (const [options, top] of [
    [{ panelMonitors: [1] }, 0],
    [{ position: Side.BOTTOM }, 0],
    [{ position: Side.TOP }, 48 + 8],
    [{ position: Side.TOP, values: { 'stockgs-keep-top-panel': true } }, 48 + 32 + 8],
    [{ position: Side.LEFT, values: { 'stockgs-keep-top-panel': true } }, 32],
  ]) {
    const { manager, LookingGlass } = await load(options)
    manager.enable()
    const glass = Object.assign(new LookingGlass(), {
      x: 0,
      width: 100,
      height: 700,
      _objInspector: { set_position() {} },
    })
    glass._resize()
    assert.equal(glass._targetY, top)
    manager.disable()
    assert.equal('_oldResize' in LookingGlass.prototype, false)
  }
})

test('with auto-hide, a menu is not higher than the space beside the panel', async () => {
  const height = (state, natural) =>
    state.manager._getBoxPointerPreferredHeight(
      { _dtpInPanel: 1, sourceActor: {} },
      { min_size: 100, natural_size: natural },
    )[1]

  for (const [position, available] of [
    [Side.TOP, 1080 - 48 - 10],
    [Side.BOTTOM, 1080 - 48 - 10],
    [Side.LEFT, 1080 - 10],
  ]) {
    const state = await load({ position, values: { intellihide: true } })
    state.manager.enable()
    assert.equal(height(state, 500), 500)
    assert.equal(height(state, 2000), available)
    // the menu of a button that is on a monitor without a panel
    state.actorMonitor = 1
    assert.equal(height(state, 2000), 2000)
  }
})

test('the overview of one app ends when the extension is disabled', async () => {
  const state = await load()
  const { manager, Workspace, sessionMode } = state
  manager.enable()
  manager.showFocusedAppInOverview('app')
  assert.notEqual(new Workspace()._isMyWindow(), 'original')

  manager.disable()
  assert.equal(new Workspace()._isMyWindow(), 'original')
  assert.equal(sessionMode.hasWorkspaces, true)
  assert.equal(state.overview.handlerCount, 0)
})

test('the lock screen keeps its own session settings', async () => {
  const { manager, Workspace, sessionMode } = await load()
  manager.enable()
  manager.showFocusedAppInOverview('app')
  Object.assign(sessionMode, { currentMode: 'unlock-dialog', hasWorkspaces: false })
  manager.disable()
  assert.equal(sessionMode.hasWorkspaces, false)
  assert.equal(new Workspace()._isMyWindow(), 'original')
})

test('the overview of one app ends when the overview closes', async () => {
  const state = await load()
  const { manager, Workspace, sessionMode, overview } = state
  manager.enable()
  manager.showFocusedAppInOverview('app')
  // a window that is just closing has no actor any more
  state.windows.push({ app: 'other', get_compositor_private: () => null })
  overview.emit('hidden')
  assert.equal(new Workspace()._isMyWindow(), 'original')
  assert.equal(sessionMode.hasWorkspaces, true)
  assert.equal(manager.focusedApp, null)

  // and it can be opened again
  manager.showFocusedAppInOverview('app')
  assert.notEqual(new Workspace()._isMyWindow(), 'original')
  overview.emit('hidden')
  assert.equal(new Workspace()._isMyWindow(), 'original')
})

test('panels that are built again are not covered by a full-screen window', async () => {
  const { manager, unredirectFor } = await load()
  manager.enable()
  assert.equal(unredirectFor.length, 0)
  manager.disable(true)
  manager.enable(true)
  assert.equal(unredirectFor.length, 1)
  assert.ok(unredirectFor[0] === manager.allPanels)
})

test('a monitor change that ends after disabling builds no panels', async () => {
  const state = await load()
  state.manager.enable()
  state.monitorManager.emit('monitors-changed')
  state.monitorsRead[0]()
  await tick()
  assert.equal(state.resets, 1)

  state.monitorManager.emit('monitors-changed')
  state.manager.disable()
  state.monitorsRead[1]()
  await tick()
  assert.equal(state.resets, 1)
})

test('new panel sizes update the desktop icons once, and not after disabling', async () => {
  const state = await load()
  state.manager.enable()
  state.margins = 0
  state.settings.emit('changed::panel-sizes')
  state.settings.emit('changed::panel-sizes')
  state.timers.run()
  assert.equal(state.margins, 1)
  state.settings.emit('changed::panel-sizes')
  state.manager.disable()
  assert.equal(state.timers.pending.size, 0)
})

test('an urgent icon dances at once, and then rests without drawing frames', async () => {
  const { IconAnimator } = await load()
  const animator = new IconAnimator({})
  const timeline = animator._timeline
  const icon = Object.assign(new EventEmitter(), { rotation_angle_z: 0 })
  animator.start()
  assert.equal(timeline.starts.length, 0)

  animator.addAnimation(icon, 'dance')
  assert.deepEqual(timeline.starts, [0])

  const angles = []
  for (let i = 0; i <= 20; i++) {
    timeline.progress = i / 20
    timeline.emit('new-frame')
    angles.push(icon.rotation_angle_z)
  }
  assert.ok(Math.max(...angles) > 14 && Math.min(...angles) < -14)
  assert.equal(angles.at(-1), 0)

  // the time from one dance to the next is three seconds
  timeline.complete()
  assert.equal(timeline.waiting, true)
  assert.equal(timeline.duration + timeline.starts.at(-1), 3000)
  assert.ok(timeline.duration <= 500)

  animator.removeAnimation(icon, 'dance')
  assert.equal(timeline.waiting, false)
  assert.equal(icon.handlerCount, 0)

  // the next urgent icon does not wait for the rest of the pause
  animator.addAnimation(icon, 'dance')
  assert.equal(timeline.starts.at(-1), 0)
  animator.pause()
  assert.equal(timeline.running, false)
  animator.start()
  assert.equal(timeline.running, true)
  animator.destroy()
  assert.equal(timeline.running, false)
})
