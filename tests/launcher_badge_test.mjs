// Run with: node --experimental-vm-modules --test tests/launcher_badge_test.mjs
// Any program in the session can send the launcher signal that sets the badge
// of an app. A badge shows a number for an installed app, whatever is sent.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter, loadModule } from './helpers.mjs'

class Variant {
  constructor(type, value) {
    Object.assign(this, { type, value })
  }
  get_type_string() {
    return this.type
  }
  unpack() {
    return this.value
  }
  get_child_value(index) {
    return this.value[index]
  }
  lookup_value(name, type) {
    const value = this.value[name] ?? null
    return value && type && value.type !== type.string ? null : value
  }
}

const tracker = { focus_app: null }
let send

const { NotificationsMonitor } = await loadModule('../src/notificationsMonitor.js', {
  'gi://Gio': {
    default: {
      DBus: {
        session: {
          signal_subscribe: (...args) => {
            send = (signature, uri, properties) =>
              args.at(-1)(null, ':1.7', '/', '', '', new Variant(signature, [
                new Variant('s', uri),
                new Variant('a{sv}', properties),
              ]))
            return 1
          },
          own_name: () => 1,
        },
      },
      DBusSignalFlags: {},
      BusNameOwnerFlags: {},
    },
  },
  'gi://GLib': {
    default: {
      VariantType: class {
        constructor(string) {
          this.string = string
        }
      },
    },
  },
  'gi://Shell': {
    default: {
      AppSystem: {
        get_default: () => ({
          lookup_app: (id) =>
            ['mail.desktop', 'org.gnome.Evolution.desktop', 'a.desktop.b.desktop'].includes(id)
              ? { id }
              : null,
        }),
      },
    },
  },
  'resource:///org/gnome/shell/ui/main.js': {
    messageTray: { getSources: () => [] },
  },
  'resource:///org/gnome/shell/misc/signals.js': { EventEmitter },
  './extension.js': { tracker },
  './utils.js': { GlobalSignalsHandler: class { add() {} } },
})

const PROTOCOL = '(sa{sv})'
const int = (value) => new Variant('x', value)
const bool = (value) => new Variant('b', value)
const text = (value) => new Variant('s', value)
const badge = (monitor, id = 'mail.desktop') => monitor.getState({ id })?.total
const urgent = (monitor, id = 'mail.desktop') => monitor.getState({ id })?.urgent

test('an app shows its count and asks for attention', () => {
  const monitor = new NotificationsMonitor()
  let updates = 0
  monitor.connect('update-mail.desktop', () => updates++)

  send(PROTOCOL, 'application://mail.desktop', {
    count: int(3),
    'count-visible': bool(true),
    urgent: bool(true),
  })
  assert.equal(badge(monitor), 3)
  assert.equal(urgent(monitor), true)
  assert.equal(updates, 1)

  // only what changed is sent
  send(PROTOCOL, 'application://mail.desktop', { count: new Variant('i', 4) })
  assert.equal(badge(monitor), 4)
  send(PROTOCOL, 'application://mail.desktop', { 'count-visible': bool(false) })
  assert.equal(badge(monitor), 0)
  assert.equal(updates, 3)
})

test('text, fractions and negative numbers are not shown as a count', () => {
  const monitor = new NotificationsMonitor()
  send(PROTOCOL, 'application://mail.desktop', { 'count-visible': bool(true) })

  for (const count of [text('Your password has expired'), new Variant('d', 1.5), int(-5)]) {
    send(PROTOCOL, 'application://mail.desktop', { count })
    assert.equal(badge(monitor), 0)
  }
})

test('properties that are not in the protocol change nothing', () => {
  const monitor = new NotificationsMonitor()
  send(PROTOCOL, 'application://mail.desktop', {
    trayCount: int(9),
    trayUrgent: bool(true),
    total: text('9'),
    other: text('x'),
    urgent: text('yes'),
    'count-visible': int(1),
  })
  assert.equal(badge(monitor), 0)
  assert.equal(urgent(monitor), false)
  assert.equal('other' in monitor.getState({ id: 'mail.desktop' }), false)
})

test('nothing is kept for an app that is not installed', () => {
  const monitor = new NotificationsMonitor()
  for (let i = 0; i < 5; i++)
    send(PROTOCOL, `application://unknown${i}.desktop`, { count: int(1) })
  assert.equal(Object.keys(monitor._state).length, 0)
})

test('a signal with another signature is ignored', () => {
  const monitor = new NotificationsMonitor()
  send('(ss)', 'application://mail.desktop', { count: int(1) })
  assert.equal(Object.keys(monitor._state).length, 0)
})

test('the ways to write an app id lead to the same app', () => {
  const monitor = new NotificationsMonitor()
  const properties = { count: int(2), 'count-visible': bool(true) }
  send(PROTOCOL, 'application://mail', properties)
  assert.equal(badge(monitor), 2)
  send(PROTOCOL, 'application://org.gnome.Evolution-alarm-notify.desktop', properties)
  assert.equal(badge(monitor, 'org.gnome.Evolution.desktop'), 2)
  send(PROTOCOL, 'application://a.desktop.b.desktop', properties)
  assert.equal(badge(monitor, 'a.desktop.b.desktop'), 2)
})
