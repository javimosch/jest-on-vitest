<p align="center"><img src="docs/icon.svg" width="112" alt="jest-on-vitest icon: a bridge carrying a passing check mark"></p>

# jest-on-vitest

Run an existing jest suite on vitest **without editing the tests or the jest config**. Experimental.

```sh
npm i -D vitest@4 github:javimosch/jest-on-vitest     # plus jsdom for jsdom tests, @vitejs/plugin-vue for Vue
npx jest-on-vitest [path filters] [--coverage]        # --coverage needs @vitest/coverage-v8
```

It reads `jest.config.*`, builds the vitest config in memory and rewrites test code on the fly: `jest.mock` and
`doMock` (hoisted as `vi.mock`), `requireActual`, `requireMock`, `require()`, `isolateModules`, automocks, and
arrow-function mock implementations used with `new`. It writes nothing in your project except a module cache under
`node_modules/.cache`. A small working project is in [`example/`](example).

## How far it gets

Measured on one private Vue 3 + TypeScript suite on jest 27 (347 test files, 3,260 tests), December 2026:

| what | result |
|---|---|
| full suite (3,260 tests), passing: jest / here | 3,250 / 3,242 |
| 5% of the files (17 files, 144 tests), latest version | 144 of 144, six runs in a row |
| same 5%, time with a warm cache | 6.5 to 7.4 s (jest: 7.0 to 7.6 s) |
| same 5%, cold cache | about 15 s, roughly twice jest (measured before the latest mock fixes) |

**The full suite finishes, but slower than jest and not with identical results.** The 347-file suite takes 164 s with a warm
cache and 175 s cold, where jest took 94 s in the same session (6 cores, 8 GB, a shared host, so treat times as rough).
8 tests fail here that pass under jest in the warm run and 10 in the cold run; not all the same ones, so some are flaky.
An earlier run had a mock that did not apply in one file, failing its 31 tests. Only one real suite has been tried, and the
last fixes were made against it. Expect to hit something on yours.

vitest's default lets each `vmForks` worker keep total memory / workers of heap, which on 8 GB filled the machine so the suite
never finished. This tool sets a third of that.

## Known gaps

- `require()` returns a writable view of a module, so tests can add properties, but code that `import`s the module does not
  see them.
- A helper that calls `require()` can become async; only callers in the same file are awaited.
- vitest does not format `%p` in `it.each` titles, so some test names differ from jest's.
- Custom babel transforms are not applied, except an `import.meta.env` to `process.env` rewrite.
- `jest.createMockFromModule` and most jest CLI flags are not supported.
- `window` and the global object differ: spying on `window.getComputedStyle` does not affect a bare `getComputedStyle()`.

To get back to jest, remove the package: nothing in your project was changed.

## Related

[matest](https://github.com/javimosch/matest) is a separate test runner by the same author that runs jest suites
directly. It is also experimental, and is not always faster than jest.

MIT
