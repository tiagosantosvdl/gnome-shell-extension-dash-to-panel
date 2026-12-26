// Run with: node --experimental-vm-modules --test tests/settings_changed_test.mjs
// A settings handler must act when its key's value changes and stay idle when
// GSettings reports a change without one, as it does for every key of every
// schema after "dconf update".
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { SourceTextModule, SyntheticModule } from 'node:vm'

class Variant {
  constructor(value) {
    this.value = JSON.stringify(value)
  }
  equal(other) {
    return this.value === other.value
  }
}

class Settings {
  values = {}
  handlers = new Map()
  settings_schema = { has_key: (key) => key in this.values }
  get_value(key) {
    assert.ok(key in this.values, 'reading an unknown key aborts the shell')
    return new Variant(this.values[key])
  }
  connect(signal, callback) {
    const id = this.handlers.size + 1
    this.handlers.set(id, { signal, callback })
    return id
  }
  disconnect(id) {
    this.handlers.delete(id)
  }
  emit(signal) {
    for (const handler of [...this.handlers.values()])
      if (handler.signal === signal) handler.callback(this, signal.split('::')[1])
  }
  set(key, value) {
    this.values[key] = value
    this.emit(`changed::${key}`)
  }
  // What a rebuilt dconf database does: every key, no new value.
  emitAll() {
    for (const key of Object.keys(this.values)) this.emit(`changed::${key}`)
  }
}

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

const Utils = await loadModule('../src/utils.js', {
  'gi://Gio': { default: { Settings } },
  'resource:///org/gnome/shell/misc/util.js': { SCROLL_TIME: 100 },
})

const panelKeys = [
  'primary-monitor',
  'multi-monitors',
  'isolate-monitors',
  'panel-positions',
  'panel-lengths',
  'panel-anchors',
  'stockgs-keep-top-panel',
]

function makeSettings() {
  const settings = new Settings()
  for (const key of panelKeys) settings.values[key] = false
  settings.values['panel-positions'] = '{}'
  return settings
}

test('a change notification without a new value runs no handler', () => {
  const settings = makeSettings()
  const handler = new Utils.GlobalSignalsHandler()
  let resets = 0
  handler.add([settings, panelKeys.map((key) => `changed::${key}`), () => resets++])

  settings.emitAll()
  settings.emitAll()
  assert.equal(resets, 0)
})

test('each real change runs the handler once, with the signal arguments', () => {
  const settings = makeSettings()
  const handler = new Utils.GlobalSignalsHandler()
  const calls = []
  handler.add([
    settings,
    panelKeys.map((key) => `changed::${key}`),
    (source, key) => calls.push([source === settings, key]),
  ])

  settings.set('multi-monitors', true)
  settings.set('panel-positions', '{"0":"TOP"}')
  assert.deepEqual(calls, [
    [true, 'multi-monitors'],
    [true, 'panel-positions'],
  ])

  settings.emitAll()
  assert.equal(calls.length, 2)

  // Back to the first value is a change again.
  settings.set('multi-monitors', false)
  assert.equal(calls.length, 3)
})

test('two handlers on one key each see the change', () => {
  const settings = makeSettings()
  const handler = new Utils.GlobalSignalsHandler()
  let first = 0
  let second = 0
  handler.add(
    [settings, 'changed::panel-lengths', () => first++],
    [settings, 'changed::panel-lengths', () => second++],
  )

  settings.set('panel-lengths', '{"0":50}')
  assert.deepEqual([first, second], [1, 1])
})

test('other signals and other objects are passed through unfiltered', () => {
  const settings = makeSettings()
  const handler = new Utils.GlobalSignalsHandler()
  let all = 0
  handler.add([settings, 'changed', () => all++])
  settings.emit('changed')
  assert.equal(all, 1)

  // An object that is no Gio.Settings and has no get_value().
  const theme = {
    handlers: [],
    connect(signal, callback) {
      this.handlers.push(callback)
      return this.handlers.length
    },
    disconnect() {},
  }
  let themed = 0
  handler.add([theme, 'changed::anything', () => themed++])
  theme.handlers.forEach((callback) => callback())
  assert.equal(themed, 1)
})

test('destroying the handler disconnects the filtered handlers', () => {
  const settings = makeSettings()
  const handler = new Utils.GlobalSignalsHandler()
  let resets = 0
  handler.add([settings, 'changed::panel-anchors', () => resets++])
  handler.destroy()

  settings.set('panel-anchors', '{"0":"MIDDLE"}')
  assert.equal(resets, 0)
  assert.equal(settings.handlers.size, 0)
})

test('a key that is not in the schema is connected without being read', () => {
  const settings = makeSettings()
  const handler = new Utils.GlobalSignalsHandler()
  let calls = 0
  handler.add([settings, 'changed::no-such-key', () => calls++])
  settings.emit('changed::no-such-key')
  assert.equal(calls, 1)
})
