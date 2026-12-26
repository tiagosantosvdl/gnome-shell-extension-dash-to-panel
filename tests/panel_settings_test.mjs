// Run with: node --experimental-vm-modules --test tests/panel_settings_test.mjs
// Panel settings are stored per monitor, in one JSON value for each setting.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadModule } from './helpers.mjs'

let connected

async function load() {
  return loadModule('../src/panelSettings.js', {
    'gi://Gio': {
      default: {
        DBus: {},
        DBusProxy: {
          makeProxyWrapper: () =>
            class {
              constructor(bus, name, path, callback) {
                queueMicrotask(() => callback(this, null))
              }
              GetCurrentStateRemote(callback) {
                callback([0, 0, connected.map(({ serial, primary }) => [
                  0, 0, 1, 0, !!primary, [['DP', 'VENDOR', 'model', serial]],
                ])], null)
              }
            },
        },
      },
    },
    './panelPositions.js': {
      TOP: 'TOP', BOTTOM: 'BOTTOM', LEFT: 'LEFT', RIGHT: 'RIGHT',
      START: 'START', MIDDLE: 'MIDDLE', END: 'END',
      WORKSPACE_SELECTOR: 'workspaceSelector',
      defaults: [{ element: 'workspaceSelector', visible: true, position: 'default' }],
    },
  })
}

function makeSettings(values = {}) {
  const settings = {
    writes: [],
    values: {
      'primary-monitor': '', 'panel-position': 'BOTTOM',
      'panel-sizes': '{}', 'panel-lengths': '{}', 'panel-positions': '{}',
      'panel-anchors': '{}', 'panel-element-positions': '{}', ...values,
    },
    get_string: (key) => settings.values[key] ?? '',
    get_int: () => 48,
    set_string: (key, value) => {
      settings.writes.push(key)
      settings.values[key] = value
    },
    connect: () => 1,
  }
  return settings
}

test('when the main monitor is unplugged, the panel moves to the one that is left', async () => {
  const PanelSettings = await load()
  const settings = makeSettings({ 'primary-monitor': 'VENDOR-B' })

  connected = [{ serial: 'A', primary: true }, { serial: 'B' }]
  await PanelSettings.init(settings)
  assert.equal(PanelSettings.getPrimaryIndex('VENDOR-B'), 1)

  // B is unplugged and another monitor takes its place
  connected = [{ serial: 'A', primary: true }, { serial: 'C' }]
  await PanelSettings.setMonitorsInfo(settings)
  assert.equal(PanelSettings.getPrimaryIndex('VENDOR-B'), 0)
  assert.equal(PanelSettings.getPrimaryIndex('VENDOR-C'), 1)
})

test('a setting that cannot be read does not stop the start', async () => {
  for (const broken of ['{"0": 30', 'null', '7', '"x"', '']) {
    const PanelSettings = await load()
    const settings = makeSettings({
      'panel-sizes': broken,
      'panel-lengths': broken,
      'panel-positions': broken,
      'panel-element-positions': broken,
    })
    connected = [{ serial: 'A', primary: true }]
    await PanelSettings.init(settings)
    PanelSettings.adjustMonitorSettings(settings)

    assert.equal(PanelSettings.getPanelSize(settings, 0), 48)
    assert.equal(PanelSettings.getPanelLength(settings, 0), 100)
    assert.equal(PanelSettings.getPanelPosition(settings, 0), 'BOTTOM')
    assert.equal(PanelSettings.getPanelElementPositions(settings, 0).length, 1)
    // what the user wrote is still there to be corrected
    assert.equal(settings.values['panel-sizes'], broken)

    // and choosing a value in the preferences works
    PanelSettings.setPanelSize(settings, 0, 32)
    assert.equal(settings.values['panel-sizes'], '{"VENDOR-A":32}')
  }
})

test('element positions of the wrong type give the default layout', async () => {
  const PanelSettings = await load()
  const settings = makeSettings({ 'panel-element-positions': '{"VENDOR-A": 5}' })
  connected = [{ serial: 'A', primary: true }]
  await PanelSettings.init(settings)
  assert.equal(PanelSettings.getPanelElementPositions(settings, 0)[0].element, 'workspaceSelector')
})

test('entries that are no panel element are left out of a layout', async () => {
  const PanelSettings = await load()
  const layout = [null, 5, 'x', {}, { element: 'unknown' }, { element: 'workspaceSelector', position: 'kept' }]
  const settings = makeSettings({ 'panel-element-positions': JSON.stringify({ 'VENDOR-A': layout }) })
  connected = [{ serial: 'A', primary: true }]
  await PanelSettings.init(settings)
  const positions = () =>
    PanelSettings.getPanelElementPositions(settings, 0).map((pos) => pos.position).join()
  assert.equal(positions(), 'kept')

  // a layout without any panel element is replaced by the default one
  for (const empty of [[], [null], [{ element: 'unknown' }]]) {
    PanelSettings.setPanelElementPositions(settings, 0, empty)
    assert.equal(positions(), 'default')
  }
})

test('a value for all monitors is written once', async () => {
  const PanelSettings = await load()
  const settings = makeSettings({ 'panel-sizes': '{"0":20,"VENDOR-B":22,"VENDOR-GONE":24}' })
  connected = [{ serial: 'A', primary: true }, { serial: 'B' }, { serial: 'C' }]
  await PanelSettings.setMonitorsInfo(settings)
  settings.writes = []

  // the preferences pass Object.keys(monitors), so strings
  PanelSettings.setPanelSize(settings, ['0', '1', '2'], 64)
  assert.equal(settings.writes.length, 1)
  assert.deepEqual(JSON.parse(settings.values['panel-sizes']), {
    'VENDOR-A': 64, 'VENDOR-B': 64, 'VENDOR-C': 64, 'VENDOR-GONE': 24,
  })

  for (const [name, key, value] of [
    ['setPanelLength', 'panel-lengths', 50],
    ['setPanelPosition', 'panel-positions', 'TOP'],
    ['setPanelAnchor', 'panel-anchors', 'END'],
    ['setPanelElementPositions', 'panel-element-positions', []],
  ]) {
    settings.writes = []
    PanelSettings[name](settings, ['0', '1', '2'], value)
    assert.equal(settings.writes.length, 1, name)
    assert.equal(Object.keys(JSON.parse(settings.values[key])).length, 3, name)
  }

  // one monitor
  PanelSettings.setPanelSize(settings, 1, 30)
  assert.equal(JSON.parse(settings.values['panel-sizes'])['VENDOR-B'], 30)
  assert.equal(JSON.parse(settings.values['panel-sizes'])['VENDOR-A'], 64)
})
