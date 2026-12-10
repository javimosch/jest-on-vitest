// the `jest` global, backed by `vi`. Calls that must be hoisted or awaited are rewritten by transform.mjs.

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
const resetModules = () => (registry++, vi.resetModules(), jest)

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
  return !project && ns && !ns.__esModule && 'default' in ns ? ns.default : ns
}
globalThis.__jov_isolate = async (fn) => { resetModules(); await fn(); resetModules() }
