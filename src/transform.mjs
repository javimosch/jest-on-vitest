import path from 'node:path'
import fs from 'node:fs'
// Rewrites jest-only constructs in test code: jest.mock -> vi.mock (so vitest hoists it), require / requireActual /
// requireMock -> awaited imports (enclosing function becomes async).
export function jestTransform(req) {
  const babel = req('@babel/core')
  const isTest = (id) => /\/tests?\/|__tests__|__mocks__|\.(test|spec)\.[jt]sx?$/.test(id) && !id.includes('/node_modules/')

  const plugin = ({ types: t }) => {
    let queue = []
    const asyncUp = (p) => {
      const fn = p.getFunctionParent()
      if (!fn) return // top-level await
      if (fn.node.kind === 'get' || fn.node.kind === 'set' || fn.node.kind === 'constructor') return
      if (!fn.node.async) { fn.node.async = true; queue.push(fn) }
    }
    const inDescribe = (p) => {
      const call = p.getFunctionParent()?.parentPath
      let c = call?.isCallExpression() ? call.node.callee : null
      while (c && !t.isIdentifier(c)) c = c.object || c.callee
      return c?.name === 'describe'
    }
    // is p directly in a test or hook callback (which may become async), as opposed to a helper or a factory?
    const inCase = (p) => {
      const fn = p.getFunctionParent()
      if (!fn) return true // top level
      const call = fn.parentPath
      let c = call?.isCallExpression() ? call.node.callee : null
      while (c && !t.isIdentifier(c)) c = c.object || c.callee
      // a mock factory itself runs while imports are still loading, before any top-level variable is set
      if (call?.isCallExpression() && (isJest(call.node.callee, 'mock') || isJest(call.node.callee, 'doMock'))) return true
      return /^(it|test|fit|xit|beforeEach|beforeAll|afterEach|afterAll)$/.test(c?.name || '')
    }
    // load once at the top of the file when the surrounding code must stay synchronous and nothing resets modules
    const hoist = (p, arg, loader, resets) => {
      if (!t.isStringLiteral(arg) || !(inDescribe(p) || (!resets && !inCase(p)))) return false
      const program = p.scope.getProgramParent().path
      const id = program.scope.generateUidIdentifier('req')
      program.pushContainer('body', t.variableDeclaration('var', [t.variableDeclarator(id, loader)]))
      // before the first statement that is not an import, so that top-level callers see it
      const decl = program.get('body').at(-1), node = decl.node
      decl.remove()
      const first = program.get('body').find((x) => !x.isImportDeclaration())
      first ? first.insertBefore(node) : program.pushContainer('body', node)
      p.replaceWith(t.cloneNode(id)); p.skip()
      return true
    }
    const isJest = (c, name) => t.isMemberExpression(c) && t.isIdentifier(c.object, { name: 'jest' }) && t.isIdentifier(c.property, { name })
    const viCall = (name, args) => t.callExpression(t.memberExpression(t.identifier('vi'), t.identifier(name)), args)
    const wrapFactory = (f) => {
      if (!t.isArrowFunctionExpression(f) && !t.isFunctionExpression(f)) return f
      // keep a synchronous factory synchronous: an async one lets two importers run it twice, giving two mocks
      const call = t.callExpression(f, [])
      const body = f.async ? t.awaitExpression(call) : call
      const mod = t.arrowFunctionExpression([], t.callExpression(t.identifier('__jov_mod'), [body]), f.async)
      return t.callExpression(t.identifier('__jov_once'), [mod])
    }
    // a named helper that became async: await its calls too (and so on up the chain)
    const awaitCallers = (program) => {
      program.scope.crawl()
      for (let i = 0; i < queue.length; i++) {
        const fn = queue[i]
        let id = fn.node.id, scope = fn.parentPath?.scope
        if (!id && fn.parentPath?.isVariableDeclarator()) id = fn.parentPath.node.id
        if (!id && fn.parentPath?.isAssignmentExpression()) id = fn.parentPath.node.left
        if (!id || !t.isIdentifier(id) || !scope) continue
        const binding = scope.getBinding(id.name)
        if (!binding) continue
        program.traverse({
          CallExpression(c) {
            if (t.isIdentifier(c.node.callee, { name: id.name }) && c.scope.getBinding(id.name) === binding && !c.parentPath.isAwaitExpression()) {
              asyncUp(c); c.replaceWith(t.awaitExpression(c.node)); c.skip()
            }
          },
        })
      }
    }
    return {
      visitor: {
        Program: { enter() { queue = [] }, exit: awaitCallers },
        CallExpression: {
          // on exit, so that a factory is already async when it is wrapped
          exit(p) {
            const { callee, arguments: args } = p.node
            if (t.isMemberExpression(callee) && t.isIdentifier(callee.object, { name: 'require' }) && t.isIdentifier(callee.property, { name: 'resolve' }) && !p.scope.hasBinding('require') && args.length === 1) {
              p.replaceWith(t.logicalExpression('||', t.callExpression(t.identifier('__jov_resolve'), [t.cloneNode(args[0])]), p.node)); p.skip()
              return
            }
            // jest's done callback: vitest only has promises
            const cb = args.at(-1)
            if (t.isIdentifier(callee) && /^(it|test|fit|beforeEach|beforeAll|afterEach|afterAll)$/.test(callee.name) && cb && (t.isArrowFunctionExpression(cb) || t.isFunctionExpression(cb)) && cb.params.length === 1 && t.isIdentifier(cb.params[0])) {
              const fin = t.identifier('__ok'), fail = t.identifier('__fail')
              const done = t.arrowFunctionExpression([t.identifier('e')], t.conditionalExpression(t.identifier('e'), t.callExpression(fail, [t.identifier('e')]), t.callExpression(fin, [])))
              const run = t.callExpression(t.arrowFunctionExpression(cb.params, cb.body, cb.async), [done])
              p.node.arguments[p.node.arguments.length - 1] = t.arrowFunctionExpression([], t.newExpression(t.identifier('Promise'), [t.arrowFunctionExpression([fin, fail], run)]))
              p.skip()
              return
            }
            if (isJest(callee, 'mock') || isJest(callee, 'doMock')) {
              // jest hoists a nested jest.mock within its block only, so imports at the top keep the real module
              const name = isJest(callee, 'mock') && !p.getFunctionParent() ? 'mock' : 'doMock'
              const a = [args[0]]
              if (args[1]) a.push(wrapFactory(args[1]))
              // no factory (automock or __mocks__): give it one, so that it is built once as well
              else if (this.opts.automock.has(args[0].value)) {
                const actual = t.awaitExpression(viCall('importActual', [t.cloneNode(args[0])]))
                const load = t.arrowFunctionExpression([], viCall('mockObject', [actual]), true)
                a.push(t.callExpression(t.identifier('__jov_once'), [load]))
              }
              p.replaceWith(viCall(name, a)); p.skip()
              return
            }
            if (isJest(callee, 'isolateModules') || isJest(callee, 'isolateModulesAsync')) {
              asyncUp(p); p.replaceWith(t.awaitExpression(t.callExpression(t.identifier('__jov_isolate'), [args[0]]))); p.skip()
              return
            }
            const resets = /jest\.(resetModules|isolateModules|doMock)/.test(this.file.code)
            let loader = null
            if (isJest(callee, 'requireActual')) loader = t.callExpression(t.identifier('__jov_req'), [t.cloneNode(args[0]), t.awaitExpression(viCall('importActual', [args[0]]))])
            else if (t.isIdentifier(callee, { name: 'require' }) && !p.scope.hasBinding('require') && args.length === 1) {
              const load = t.callExpression(t.identifier('__jov_req'), [t.cloneNode(args[0]), t.awaitExpression(t.importExpression(t.cloneNode(args[0])))])
              if (hoist(p, args[0], load, resets)) return
              asyncUp(p); p.replaceWith(load); p.skip()
              return
            }
            if (isJest(callee, 'requireMock')) loader = t.importExpression(args[0])
            const value = loader && (isJest(callee, 'requireActual') ? loader : t.awaitExpression(loader))
            if (value && hoist(p, args[0], value, resets)) return
            if (value) { asyncUp(p); p.replaceWith(value); p.skip() }
          },
        },
      },
    }
  }

  // many jest setups rewrite import.meta.env to process.env with babel, and tests then set process.env: ask the
  // project's own babel config whether it does
  let envRewrite
  const rewritesEnv = () => (envRewrite ??= babel
    .transformAsync('x = import.meta.env.JOV_PROBE', { filename: path.join(process.cwd(), 'jov-probe.js'), cwd: process.cwd(), envName: 'test' })
    .then((out) => /process\.env\.JOV_PROBE/.test(out.code), () => false))

  // likewise for import.meta.glob, which jest cannot run: projects stub it with babel. Use the same stub.
  let globStub
  const stubbedGlob = () => (globStub ??= babel
    .transformAsync('x = import.meta.glob("./jov-probe/*.js")', { filename: path.join(process.cwd(), 'jov-probe.js'), cwd: process.cwd(), envName: 'test' })
    .then((out) => {
      const value = /\bx = ([\s\S]*?);?\s*$/.exec(out.code)?.[1]
      // only a self-contained expression will do
      return value && !/import\.meta|\brequire\b|jov-probe|_interop/.test(value) ? '(' + value + ')' : null
    }, () => null))

  return {
    name: 'jest-on-vitest',
    enforce: 'pre',
    // order 'pre': ahead of vitest's own replacement of import.meta.env
    transform: { order: 'pre', async handler(source, id) {
      const file = id.split('?')[0]
      let code = source
      if (/\.[jt]sx?$/.test(file) && !file.includes('/node_modules/') && code.includes('import.meta.env.') && (await rewritesEnv())) code = code.replace(/\bimport\.meta\.env\.(?=[A-Za-z_$])/g, 'process.env.')
      // `globalThis.import.meta.env` is an ordinary object, which vitest's textual replacement would take for the real one
      if (/\.[jt]sx?$/.test(file) && !file.includes('/node_modules/')) code = code.replace(/\.import\.meta\.env\b/g, '["import"].meta.env')
      if (/\.[jt]sx?$/.test(file) && !file.includes('/node_modules/') && code.includes('import.meta.glob(')) {
        const stub = await stubbedGlob()
        // keep the line count, so that stack traces stay right
        if (stub) code = code.replace(/\bimport\.meta\.glob\((?:[^()]|\([^()]*\))*\)/g, (call) => stub.replace(/\n/g, ' ') + '\n'.repeat(call.split('\n').length - 1))
      }
      const changed = code === source ? null : { code, map: null }
      if (!isTest(file) || !/\.[jt]sx?$/.test(file) || !/\bjest\.|\brequire(\.resolve)?\(|\b(it|test|beforeEach|beforeAll|afterEach|afterAll)\(/.test(code)) return changed
      // project modules mocked without a factory and without a __mocks__ file are automocked once (see __jov_once)
      const automock = new Set()
      for (const [, spec] of code.matchAll(/jest\.mock\(\s*['"]([^'"]+)['"]\s*,?\s*\)/g)) {
        const found = (await this.resolve(spec, id))?.id.split('?')[0]
        if (!found || found.includes('/node_modules/')) continue
        const stem = path.basename(found, path.extname(found)), dir = path.join(path.dirname(found), '__mocks__')
        if (!['.js', '.ts', '.jsx', '.tsx'].some((x) => fs.existsSync(path.join(dir, stem + x)))) automock.add(spec)
      }
      const out = await babel.transformAsync(code, {
        filename: file, babelrc: false, configFile: false, sourceMaps: true, plugins: [[plugin, { automock }]],
        parserOpts: { plugins: ['typescript', 'jsx'], allowAwaitOutsideFunction: true },
      })
      return { code: out.code, map: out.map }
    } },
  }
}
