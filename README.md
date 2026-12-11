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
| full suite, tests jest passes that also pass here | 3,208 of 3,258 (98.5%), before the latest mock fixes |
| 5% of the files (17 files, 144 tests), latest version | 144 of 144, six runs in a row |
| same 5%, time with a warm cache | 6.5 to 7.4 s (jest: 7.0 to 7.6 s) |
| same 5%, cold cache | about 15 s, roughly twice jest (measured before the latest mock fixes) |

**The full suite does not currently finish.** With the current settings (`vmForks`) the 347-file suite was still running
after 15 minutes, in three runs out of three, on a 6-core container with 8 GB where jest takes 63 to 92 s. Memory peaked at
about 7.8 GB, at the container's limit, which is the likely cause but not confirmed. The speed figures above hold for the
small subset only. Only one real suite has been tried. Expect to hit something on yours.

## Known gaps

- Module objects are read-only (ES module namespaces): tests that add properties to a required module fail.
- A helper that calls `require()` can become async; only callers in the same file are awaited.
- vitest does not format `%p` in `it.each` titles, so some test names differ from jest's.
- `jest.createMockFromModule`, most jest CLI flags and custom babel transforms (for example `import.meta` rewrites)
  are not applied.
- `done` callbacks are not supported by vitest.

To get back to jest, remove the package: nothing in your project was changed.

## Related

[matest](https://github.com/javimosch/matest) is a separate test runner by the same author that runs jest suites
directly. It is also experimental, and is not always faster than jest.

MIT
