// jest config -> vitest `test` options and vite aliases.
import path from 'node:path'

const defined = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))

export function translate(jest, root, shim) {
  const sub = (s) => s.replace(/<rootDir>/g, root)
  const alias = Object.entries(jest.moduleNameMapper || {}).map(([key, to]) => {
    // vite replaces only the matched part of an id, jest replaces the whole id
    let find = key
    if (!find.startsWith('^')) find = '^.*?' + find
    if (!find.endsWith('$') && !find.endsWith('(.*)')) find += '.*$'
    const target = Array.isArray(to) ? to[0] : to
    return { find: new RegExp(find), replacement: target.includes('<rootDir>') || target.includes('$') ? sub(target) : target }
  })
  const setup = [...(jest.setupFiles || []), ...(jest.setupFilesAfterEnv || [])].map((f) => path.resolve(root, sub(f)))
  const include = jest.testMatch?.map((g) => sub(g).replace(root + '/', '')) || ['**/__tests__/**/*.[jt]s?(x)', '**/?(*.)+(spec|test).[jt]s?(x)']
  const exclude = ['**/node_modules/**', ...(jest.testPathIgnorePatterns || []).filter((p) => p !== '/node_modules/').map((p) => '**' + p.replace(/\\/g, '') + '**')]
  const env = (jest.testEnvironment || 'node').replace(/^jest-environment-/, '')
  return {
    alias,
    test: {
      globals: true,
      env: { JOV_ALIASES: JSON.stringify(Object.entries(jest.moduleNameMapper || {}).map(([key, to]) => [key, sub(Array.isArray(to) ? to[0] : to)])), JOV_PROJECT_IDS: JSON.stringify(Object.entries(jest.moduleNameMapper || {}).filter(([, to]) => String(to).includes('<rootDir>/')).map(([key]) => key)) },
      environment: env,
      environmentOptions: env === 'jsdom' ? { jsdom: { url: jest.testEnvironmentOptions?.url || 'http://localhost/' } } : undefined,
      include, exclude,
      setupFiles: [shim, ...setup],
      testTimeout: jest.testTimeout || 5000,
      clearMocks: !!jest.clearMocks, mockReset: !!jest.resetMocks, restoreMocks: !!jest.restoreMocks,
      // vitest rejects explicit undefined here, so only set what the jest config has
      coverage: defined({
        include: jest.collectCoverageFrom?.filter((g) => !g.startsWith('!')),
        exclude: jest.collectCoverageFrom?.filter((g) => g.startsWith('!')).map((g) => g.slice(1)),
        reporter: jest.coverageReporters,
        reportsDirectory: jest.coverageDirectory ? sub(jest.coverageDirectory) : 'coverage',
      }),
    },
  }
}
