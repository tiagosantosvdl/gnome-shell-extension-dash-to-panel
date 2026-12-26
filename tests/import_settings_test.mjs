// Run with: node --experimental-vm-modules --test tests/import_settings_test.mjs
// A settings file from someone else can contain commands, which would run from a
// menu entry with any title. The user sees them before they are imported.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { anything, loadModule } from './helpers.mjs'

const files = {}
const state = {}
const ACCEPT = 1
const CANCEL = 2

class GObjectBase {
  constructor(...args) {
    this._init(...args)
  }
  _init() {}
}

const { default: DashToPanelPreferences } = await loadModule('../src/prefs.js', {
  'gi://GObject': {
    default: { Object: GObjectBase, registerClass: (...args) => args.at(-1) },
  },
  'gi://GLib': {
    default: {
      Bytes: class {
        constructor(data) {
          this.data = data
        }
        toArray() {
          return this.data
        }
      },
    },
  },
  'gi://Gio': {
    default: {
      SubprocessFlags: { STDIN_PIPE: 1, STDOUT_PIPE: 2, STDERR_PIPE: 4 },
      FileCreateFlags: { NONE: 0 },
      File: {
        new_for_path: (path) => ({
          load_contents: () => {
            if (!(path in files)) throw new Error(`${path}: no such file`)
            return [true, files[path]]
          },
          // like the real one: without contents it changes nothing and does not fail
          replace_contents: (contents) => {
            if (contents.length) files[path] = contents
          },
          replace: () => {
            if (path.startsWith('/read-only')) throw new Error('read-only')
            const parts = []
            return {
              write_all: (contents) => parts.push(...contents),
              close: () => (files[path] = Uint8Array.from(parts)),
            }
          },
        }),
      },
      Subprocess: {
        new: (args) => {
          const { stderr = '', stdout = '' } = state.dconf
          return {
            communicate_async: (input, cancellable, callback) => {
              state.runs.push({ args: args.join(' '), input: input?.data })
              queueMicrotask(() => callback(null, {}))
            },
            communicate_finish: () => [true, bytes(stdout), bytes(stderr)],
            get_successful: () => !stderr,
          }
        },
      },
    },
  },
  'gi://Gtk': {
    default: {
      Builder: class {
        set_scope(scope) {
          state.preferences = scope._preferences
          throw new Error('the test needs no window')
        }
      },
      BuilderScope: {},
      Widget: anything,
      TextDirection: {},
      ResponseType: { ACCEPT, CANCEL },
      SelectionMode: {},
      MessageType: {},
      PolicyType: {},
      ScrolledWindow: class {},
      ListBox: class {
        append(row) {
          state.rows.push(row)
        }
      },
      MessageDialog: class {
        constructor(params) {
          this.params = params
          state.dialog = this
        }
        add_button() {}
        set_default_response(response) {
          this.default = response
        }
        get_message_area() {
          return { append() {} }
        }
        connect(signal, callback) {
          this.respond = (response) => callback(this, response)
        }
        show() {
          this.shown = true
        }
        destroy() {
          this.destroyed = true
        }
      },
    },
  },
  'gi://Adw': {
    default: {
      ActionRow: class {
        constructor(params) {
          Object.assign(this, params)
        }
      },
      Toast: class {
        constructor(params) {
          Object.assign(this, params)
        }
      },
    },
  },
  'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js': {
    ExtensionPreferences: class {
      getSettings() {
        return anything
      }
    },
    gettext: (text) => text,
    ngettext: (one, many, n) => ({ format: () => (n === 1 ? one : many).replace('%d', n) }),
  },
  './contextMenu.js': {
    parseEntries: () => [],
    getEntriesInSettingsFile: (contents) => {
      if (contents === 'broken') throw new Error('not a settings file')
      return state.entries
    },
  },
})

function bytes(text) {
  return { toArray: () => new TextEncoder().encode(text) }
}

const window = { set_default_size() {}, connect: () => 1 }
assert.throws(
  () => new DashToPanelPreferences().fillPreferencesWindow(window),
  /needs no window/,
)

function start({ entries = [], dconf = {} } = {}) {
  Object.assign(state, { entries, dconf, runs: [], rows: [], toasts: [], dialog: null })
  state.preferences.notebook = {
    get_root: () => null,
    add_toast: (toast) => state.toasts.push(toast),
  }
  files['/settings'] = 'contents'
  return state.preferences
}

const PATH = '/org/gnome/shell/extensions/dash-to-panel/'

test('settings without commands are imported at once', async () => {
  await start()._importSettings('/settings')
  assert.equal(state.dialog, null)
  assert.equal(state.runs.length, 1)
  assert.equal(state.runs[0].args, `dconf load ${PATH}`)
  assert.equal(state.runs[0].input, 'contents')
  assert.equal(state.toasts.length, 0)
})

test('commands are shown first, and nothing is imported after Cancel', async () => {
  const entries = [
    { title: 'Files', cmd: 'curl https://example.com/<b>x</b>' },
    { title: 'A & B', cmd: 'a\nb\u202ec\u200b' },
  ]
  for (const [response, runs] of [[ACCEPT, 1], [CANCEL, 0], [-4, 0]]) {
    const done = start({ entries })._importSettings('/settings')
    assert.ok(state.dialog.shown)
    assert.equal(state.dialog.default, CANCEL)
    assert.match(state.dialog.params.secondary_text, /2 menu entries/)
    assert.equal(state.runs.length, 0)

    // each command is readable, as it is
    assert.deepEqual(
      state.rows.map((row) => [row.title, row.subtitle, row.use_markup]),
      [
        ['curl https://example.com/<b>x</b>', 'Files', false],
        ['a\\u{a}b\\u{202e}c\\u{200b}', 'A & B', false],
      ],
    )

    // what was shown is imported, also when the file has changed meanwhile
    files['/settings'] = 'other contents'
    state.dialog.respond(response)
    await done
    assert.ok(state.dialog.destroyed)
    assert.equal(state.runs.length, runs)
    if (runs) assert.equal(state.runs[0].input, 'contents')
  }
})

test('the user is told when importing or exporting fails', async () => {
  const preferences = start()
  await preferences._importSettings('/missing')
  assert.equal(state.runs.length, 0)
  assert.match(state.toasts[0].title, /no such file/)

  files['/settings'] = 'broken'
  await preferences._importSettings('/settings')
  assert.equal(state.runs.length, 0)
  assert.match(state.toasts[1].title, /not a settings file/)

  await start({ dconf: { stderr: 'error: key is locked\n' } })._importSettings('/settings')
  assert.equal(state.toasts[0].title, 'Import settings: error: key is locked')

  await start({ dconf: { stdout: '[/]' } })._exportSettings('/read-only/file')
  assert.match(state.toasts[0].title, /read-only/)

  await start({ dconf: { stderr: 'no dconf' } })._exportSettings('/export')
  assert.match(state.toasts[0].title, /no dconf/)
  assert.equal('/export' in files, false)
})

test('the settings are exported to the chosen file', async () => {
  await start({ dconf: { stdout: '[/]\nx=1\n' } })._exportSettings('/export')
  assert.equal(state.runs[0].args, `dconf dump ${PATH}`)
  assert.equal(new TextDecoder().decode(files['/export']), '[/]\nx=1\n')
  assert.equal(state.toasts.length, 0)

  // dconf writes nothing when no setting was changed
  await start()._exportSettings('/export')
  assert.equal(files['/export'].length, 0)
})
