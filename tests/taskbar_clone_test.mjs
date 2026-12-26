// Run with: node --experimental-vm-modules --test tests/taskbar_clone_test.mjs
// Loads the real src/taskbar.js with mocked Shell APIs and checks the raised
// clone of a taskbar item: it must not outlive its item.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { SourceTextModule, SyntheticModule } from 'node:vm'

class Actor {
  constructor(props = {}) {
    this.handlers = new Map()
    this.nextHandlerId = 1
    this.children = []
    this.parent = null
    this.destroyed = false
    Object.assign(this, props)
  }
  connect(signal, fn) {
    const id = this.nextHandlerId++
    this.handlers.set(id, { signal, fn })
    return id
  }
  disconnect(id) {
    if (!this.handlers.delete(id)) throw new Error(`no handler ${id}`)
  }
  emit(signal, ...args) {
    for (const h of [...this.handlers.values()])
      if (h.signal === signal) h.fn(this, ...args)
  }
  handlerCount(signal) {
    return [...this.handlers.values()].filter((h) => h.signal === signal).length
  }
  // Like Clutter: the destroy signal first, then the children.
  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    this.emit('destroy')
    for (const child of [...this.children]) child.destroy()
    this.parent?.remove_child(this)
  }
  add_child(child) {
    child.parent = this
    this.children.push(child)
  }
  remove_child(child) {
    this.children.splice(this.children.indexOf(child), 1)
    child.parent = null
  }
  get_parent() {
    return this.parent
  }
  get_transformed_position() {
    return [10, 20]
  }
  get_transformed_size() {
    return [32, 32]
  }
  set_position(x, y) {
    this.position = [x, y]
  }
  bind_property() {}
}

class Bin extends Actor {
  constructor({ child, ...props } = {}) {
    super(props)
    if (child) {
      this.child = child
      this.add_child(child)
    }
  }
}

class DashItemContainer extends Actor {
  constructor() {
    super()
    this._init()
  }
  _init() {}
  // GNOME Shell sets this and destroys the item when the animation completes.
  animateOutAndDestroy() {
    this.animatingOut = true
  }
}

const idles = []
function flushIdles() {
  while (idles.length) idles.shift()()
}

const uiGroup = new Actor()
const empty = {}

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

const { TaskbarItemContainer } = await loadModule('../src/taskbar.js', {
  'gi://Clutter': { default: {} },
  'gi://Gio': { default: {} },
  'gi://GLib': {
    default: {
      PRIORITY_DEFAULT_IDLE: 200,
      SOURCE_REMOVE: false,
      idle_add: (priority, fn) => idles.push(fn),
    },
  },
  'gi://GObject': {
    default: {
      registerClass: (...args) => args.at(-1),
      BindingFlags: { SYNC_CREATE: 2 },
    },
  },
  'gi://Graphene': { default: {} },
  'gi://Shell': { default: {} },
  'gi://St': {
    default: {
      Widget: Actor,
      Bin,
      Side: { TOP: 0, RIGHT: 1, BOTTOM: 2, LEFT: 3 },
    },
  },
  'resource:///org/gnome/shell/ui/appFavorites.js': empty,
  'resource:///org/gnome/shell/ui/dash.js': { DashItemContainer },
  'resource:///org/gnome/shell/ui/dnd.js': empty,
  'resource:///org/gnome/shell/ui/main.js': {
    overview: { searchController: {} },
    uiGroup,
  },
  'resource:///org/gnome/shell/misc/signals.js': { EventEmitter: class {} },
  './appIcons.js': empty,
  './panelManager.js': empty,
  './panelSettings.js': empty,
  './panelPositions.js': empty,
  './utils.js': empty,
  './windowPreview.js': empty,
  './extension.js': { SETTINGS: {}, tracker: {} },
})

// A taskbar item in its box, inside the scroll view, with an app icon whose
// clone button the raised clone is made from.
function makeItem() {
  uiGroup.children.length = 0
  idles.length = 0
  const adjustment = new Actor()
  const scrollView = new Actor({ get_hadjustment: () => adjustment })
  const box = new Actor()
  scrollView.add_child(box)

  const source = new Actor({ opacity: 255 })
  const iconActor = new Actor({
    _delegate: {
      getCloneButton: () => {
        const cloneButton = new Actor()
        cloneButton.child = new Actor({ source })
        cloneButton.add_child(cloneButton.child)
        return cloneButton
      },
    },
  })
  const container = new TaskbarItemContainer()
  container._dtpPanel = {
    geom: { vertical: false },
    panelBox: { translation_x: 0, translation_y: 0 },
  }
  container.translation_x = container.translation_y = 0
  container.child = iconActor
  container.add_child(iconActor)
  box.add_child(container)
  return { container, box, adjustment, source }
}

test('destroying an item destroys its raised clone', () => {
  // resetAppIcons() and the first redisplay destroy items directly.
  const { container, box, adjustment } = makeItem()
  container._createRaisedClone()
  assert.equal(uiGroup.children.length, 1)
  assert.equal(box.handlerCount('notify::allocation'), 1)
  assert.equal(adjustment.handlerCount('notify::value'), 1)

  container.destroy()
  flushIdles()
  assert.equal(box.handlerCount('notify::allocation'), 0)
  assert.equal(adjustment.handlerCount('notify::value'), 0)
  assert.equal(uiGroup.children.length, 0)
  assert.equal(container._raisedClone, undefined)
})

test('animating out still restores the source and drops the clone', () => {
  const { container, box, adjustment, source } = makeItem()
  container._createRaisedClone()
  assert.equal(source.opacity, 0)

  container.animateOutAndDestroy()
  assert.equal(source.opacity, 255)
  assert.equal(container._raisedClone, undefined)
  assert.equal(box.handlerCount('notify::allocation'), 0)
  assert.equal(adjustment.handlerCount('notify::value'), 0)
  container.destroy() // the end of the animation
  flushIdles()
  assert.equal(uiGroup.children.length, 0)
})

test('an item that is animating out raises no clone', () => {
  const { container } = makeItem()
  const created = new Error('clone created')
  container._createRaisedClone = () => {
    throw created
  }
  assert.throws(() => container.raise(1), (e) => e === created)

  container.animateOutAndDestroy()
  container.raise(1)
})
