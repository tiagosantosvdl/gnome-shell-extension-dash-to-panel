// Loads the real extension modules in Node, with replacements for their imports.
import { readFile } from 'node:fs/promises'
import { SourceTextModule, SyntheticModule } from 'node:vm'

// Stands for whatever a test does not look at: every property of it is itself,
// and it can be called and constructed.
export const anything = new Proxy(function () {}, {
  get: (target, name) => {
    if (name === Symbol.toPrimitive) return () => 0
    if (name === Symbol.iterator) return () => [][Symbol.iterator]()
    // must not look like a promise
    if (name === 'then') return undefined
    if (name === 'prototype') return target.prototype
    return anything
  },
  set: () => true,
  apply: () => anything,
  construct: () => ({}),
})

function importedNames(source, specifier) {
  const names = new Set(['default'])
  for (const [, clause, from] of source.matchAll(/import\s+([^'"]+?)\s+from\s+'([^']+)'/g)) {
    if (from !== specifier) continue
    for (const name of clause.match(/\{([^}]*)\}/)?.[1].split(',') ?? [])
      if (name.trim()) names.add(name.trim().split(/\s+as\s+/)[0])
    const namespace = clause.match(/\*\s+as\s+(\w+)/)?.[1]
    if (namespace)
      for (const [, name] of source.matchAll(new RegExp(`\\b${namespace}\\.(\\w+)`, 'g')))
        names.add(name)
  }
  return names
}

export async function loadModule(path, imports) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8')
  const module = new SourceTextModule(source)
  await module.link((specifier) => {
    const exports = { ...imports[specifier] }
    for (const name of importedNames(source, specifier))
      if (!(name in exports)) exports[name] = anything
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [name, value] of Object.entries(exports)) this.setExport(name, value)
    })
  })
  await module.evaluate()
  return module.namespace
}

// The emitter that the Shell and the extension use (misc/signals.js).
export class EventEmitter {
  #handlers = new Map()
  #nextId = 1
  connect(signal, callback) {
    this.#handlers.set(this.#nextId, { signal, callback })
    return this.#nextId++
  }
  disconnect(id) {
    if (!this.#handlers.delete(id)) throw new Error(`no handler ${id}`)
  }
  emit(signal, ...args) {
    for (const handler of [...this.#handlers.values()])
      if (handler.signal === signal) handler.callback(this, ...args)
  }
  get handlerCount() {
    return this.#handlers.size
  }
}

// GLib's timers, which run only when the test says so.
export class Timers {
  pending = new Map()
  #nextId = 1
  add = (priority, ...rest) => {
    this.pending.set(this.#nextId, rest.at(-1))
    return this.#nextId++
  }
  remove = (id) => {
    if (!this.pending.delete(id)) throw new Error(`no timer ${id}`)
  }
  run() {
    for (const [id, callback] of [...this.pending]) {
      if (!this.pending.delete(id)) continue
      callback()
    }
  }
  get GLib() {
    return {
      PRIORITY_LOW: 300,
      PRIORITY_DEFAULT: 0,
      SOURCE_REMOVE: false,
      timeout_add: this.add,
      idle_add: this.add,
      source_remove: this.remove,
      Source: { remove: this.remove },
    }
  }
}

export const tick = () => new Promise((resolve) => setImmediate(resolve))
