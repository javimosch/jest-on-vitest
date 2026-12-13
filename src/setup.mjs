// the `jest` global, backed by `vi`. Calls that must be hoisted or awaited are rewritten by transform.mjs.
import fs from 'node:fs'

// vitest calls `new impl()` for `new mock()`, which an arrow function cannot do; jest only calls it
const callable = (f) => (typeof f !== 'function' || f.prototype || f.constructor.name === 'AsyncFunction' ? f : function (...a) { return f.apply(this, a) })
const mockFn = (impl) => {
  const m = vi.fn(callable(impl))
  for (const k of ['mockImplementation', 'mockImplementationOnce']) {
    const set = m[k].bind(m)
    m[k] = (f) => set(callable(f))
  }
  return m
}

// jest runs a mock factory once per module registry; vitest can run it again when two imports of the module are in flight
let registry = 0
globalThis.__jov_once = (factory) => {
  let made, value
  return () => (made === registry ? value : ((made = registry), (value = factory())))
}
// vitest keeps mocked modules across resetModules; jest builds fresh ones
const resetMocked = () => {
  for (const mock of globalThis.__vitest_mocker__?.getMockerRegistry?.().registryById?.values() || []) if (mock.type === 'manual') mock.cache = undefined
  for (const [id, node] of globalThis.__vitest_worker__?.evaluatedModules?.idToModuleMap || []) {
    if (id.startsWith('mock:')) Object.assign(node, { promise: undefined, exports: undefined, evaluated: false, mockedExports: undefined })
  }
}
const resetModules = () => (registry++, vi.resetModules(), resetMocked(), jest)

const own = {
  resetModules,
  fn: mockFn,
  setTimeout: (ms) => (vi.setConfig({ testTimeout: ms, hookTimeout: ms }), jest),
  createMockFromModule: () => { throw new Error('jest-on-vitest: jest.createMockFromModule is not supported') },
  now: () => Date.now(),
}
const jest = new Proxy(own, {
  get: (t, k) => (k in t ? t[k] : typeof vi[k] === 'function' ? vi[k].bind(vi) : vi[k]),
})
globalThis.jest = jest
// code asks for this to know it runs under jest
process.env.JEST_WORKER_ID ??= process.env.VITEST_POOL_ID || '1'

// what a jest factory returns is the module itself (CommonJS); vitest wants a namespace object
globalThis.__jov_mod = (v) => {
  if (v && typeof v === 'object' && 'default' in v) return v
  if (v && typeof v === 'object') return new Proxy({ ...v, default: v }, { has: () => true, get: (t, k) => (k === 'then' ? undefined : t[k]) })
  return { default: v }
}
// require(x) of a package gives module.exports, of a project file the namespace
// the ids the project maps to its own files (jest moduleNameMapper), as opposed to packages
const projectIds = JSON.parse(process.env.JOV_PROJECT_IDS || '[]').map((s) => new RegExp(s))
globalThis.__jov_req = (id, ns) => {
  const project = /^(\.|\/|src\/)/.test(id) || projectIds.some((re) => re.test(id))
  // a package mocked or published as an ES module keeps its namespace; a CommonJS one is its default export
  return mutable(!project && ns && !ns.__esModule && 'default' in ns ? ns.default : ns)
}
// jest's module objects accept new properties (Vue.$auth = ...), ES namespaces do not: hand out one writable view of each
const views = new WeakMap()
const mutable = (ns) => {
  if (!ns || typeof ns !== 'object' || Object.isExtensible(ns)) return ns
  if (!views.has(ns)) {
    views.set(ns, new Proxy({}, {
      get: (t, k) => (k in t ? t[k] : ns[k]),
      has: (t, k) => k in t || k in ns,
      ownKeys: (t) => [...new Set([...Reflect.ownKeys(ns), ...Reflect.ownKeys(t)])],
      getOwnPropertyDescriptor: (t, k) => Reflect.getOwnPropertyDescriptor(t, k) || (k in ns ? { value: ns[k], enumerable: true, configurable: true, writable: true } : undefined),
    }))
  }
  return views.get(ns)
}
// require.resolve of an id that moduleNameMapper maps; Node cannot resolve those
const aliases = JSON.parse(process.env.JOV_ALIASES || '[]').map(([key, to]) => [new RegExp(key), to])
globalThis.__jov_resolve = (id) => {
  const hit = aliases.find(([re]) => re.test(id))
  if (!hit) return null
  const found = hit[0].exec(id)
  const base = hit[1].replace(/\$(\d+)/g, (_, n) => found[n] ?? '')
  return ['', '.js', '.ts', '.jsx', '.tsx', '.json', '.vue', '/index.js', '/index.ts'].map((x) => base + x).find((f) => fs.existsSync(f) && fs.statSync(f).isFile()) || null
}
// jest's isolateModules loads modules afresh but reuses the mocks that already exist
globalThis.__jov_isolate = async (fn) => { vi.resetModules(); await fn(); vi.resetModules() }
