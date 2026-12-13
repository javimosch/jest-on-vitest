// Reads the project's jest config and runs vitest with an equivalent in-memory config. Writes nothing in the project.
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { pathToFileURL, fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { translate } from './config.mjs'
import { jestTransform } from './transform.mjs'

// the module cache must not survive a change of this tool: its transform is not part of vite's cache key
function selfHash() {
  const h = createHash('sha256')
  for (const f of ['transform.mjs', 'config.mjs', 'setup.mjs']) h.update(fs.readFileSync(new URL('./' + f, import.meta.url)))
  return h.digest('hex').slice(0, 12)
}

export async function run(argv) {
  const root = process.cwd()
  const req = createRequire(path.join(root, 'package.json'))
  const load = async (id) => import(pathToFileURL(req.resolve(id)).href)
  const cfgFile = ['jest.config.js', 'jest.config.cjs', 'jest.config.mjs', 'jest.config.json'].map((f) => path.join(root, f)).find(fs.existsSync)
  let jest = {}
  if (cfgFile) jest = cfgFile.endsWith('.json') ? JSON.parse(fs.readFileSync(cfgFile)) : (await import(pathToFileURL(cfgFile).href)).default
  else jest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).jest || {}

  const filters = []
  const extra = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith('--testPathPattern=')) filters.push(a.slice(18))
    else if (a === '--json') { extra.reporters = ['json']; extra.outputFile = argv[++i] }
    else if (a === '--coverage') extra.coverage = true
    else if (!a.startsWith('-')) filters.push(a)
    else console.error('jest-on-vitest: ignoring option ' + a)
  }

  const plugins = [jestTransform(req)]
  try { const vue = await load('@vitejs/plugin-vue'); plugins.unshift((vue.default.default || vue.default)()) } catch {}
  const { test, alias } = translate(jest, root, fileURLToPath(new URL('./setup.mjs', import.meta.url)))
  const { coverage: wantCoverage, ...rest } = extra
  const { startVitest } = await load('vitest/node')
  const vitest = await startVitest('test', filters, {
    ...test, ...rest, root,
    // vm workers keep externalized packages and the compiled transforms warm: about as fast as jest, where the
    // default forks pool was 1.5x to 4x slower on a real suite
    pool: 'vmForks',
    // vitest's default is total memory / workers for each worker's heap alone: on 8 GB a large suite filled the
    // machine and never finished. A third of that recycles workers in time.
    vmMemoryLimit: 1 / (3 * Math.max(os.availableParallelism() - 1, 1)),
    experimental: { fsModuleCache: true, fsModuleCachePath: path.join(root, 'node_modules', '.cache', 'jest-on-vitest', selfHash()) }, config: false, watch: false, run: true,
    coverage: { ...test.coverage, enabled: !!wantCoverage },
  }, { configFile: false, envDir: false, plugins, server: { fs: { strict: false } }, resolve: { alias, extensions: ['.mjs', '.js', '.ts', '.jsx', '.tsx', '.json', '.vue'] } })
  await vitest?.close()
}
