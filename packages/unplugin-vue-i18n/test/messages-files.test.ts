import rspack from '@rspack/core'
import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import os from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { createServer as createServer6 } from 'rollup-vite'
import { createServer as createServer8 } from 'vite'
import { afterEach, describe, expect, test, vi } from 'vitest'
import webpack from 'webpack'
import rspackPlugin from '../src/rspack'
import vueI18n from '../src/vite'
import webpackPlugin from '../src/webpack'
import { isTestFramework } from './utils'

import type { PluginOptions } from '../src/types'

type Environment = {
  name: string
  transformRequest: (url: string) => Promise<{ code: string } | null>
}
type DevServer = {
  close: () => Promise<void>
  watcher: { emit: (event: string, path: string) => void }
  environments: { client: Environment; ssr: Environment }
}
type HotUpdate = { file: string; modules: { id: string | null }[] }
type Stats = { hasErrors: () => boolean; compilation: { contextDependencies: Iterable<string> } }
type Compiler = {
  run: (handler: (err: Error | null, stats?: Stats) => void) => void
  watch: (
    options: object,
    handler: (err: Error | null, stats?: Stats) => void
  ) => { close: (callback: () => void) => void }
}

const CREATE_SERVERS = {
  vite6: createServer6,
  vite8: createServer8
} as unknown as Record<string, (config: object) => Promise<DevServer>>

const BUNDLE = '\0@intlify/unplugin-vue-i18n/messages'
const IMPORT_BUNDLE = "import messages from '@intlify/unplugin-vue-i18n/messages'\n"

const cleanups: (() => unknown)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

// a project with locale files, and functions to write and remove them
function createProject(files: Record<string, string>) {
  const root = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-files-')))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  const path = (name: string) => join(root, 'src/locales', name).replaceAll('\\', '/')
  const write = (name: string, content: string) => {
    fs.mkdirSync(dirname(path(name)), { recursive: true })
    fs.writeFileSync(path(name), content, 'utf8')
  }
  const remove = (name: string) => fs.rmSync(path(name))
  fs.mkdirSync(join(root, 'src'))
  for (const [name, content] of Object.entries(files)) write(name, content)
  return { root, path, write, remove, include: [join(root, 'src/locales/**')] }
}

// The `messages` bundle has the locale files of its last build only, so it has to be loaded again when
// files are added and removed, and the page has to be reloaded with it (#794)
describe.skipIf(!isTestFramework('vite'))('locale files changed on the Vite dev server', () => {
  // Start a server without a watcher, so that the tests send the events themselves. `emit` returns what the
  // server updates in each environment: the ids of the modules, without the root
  async function start(
    files: Record<string, string>,
    {
      main,
      links = {},
      pattern = '**',
      ...options
    }: PluginOptions & { main?: string; links?: Record<string, string>; pattern?: string } = {}
  ) {
    const project = createProject(files)
    const { root, path } = project
    for (const [name, target] of Object.entries(links)) {
      fs.mkdirSync(path(''), { recursive: true })
      // `junction` needs no privileges on Windows
      fs.symlinkSync(target, path(name), 'junction')
    }
    fs.writeFileSync(join(root, 'src/main.js'), main || `${IMPORT_BUNDLE}console.log(messages)\n`)
    const updates = new Map<string, string[]>()
    const recorder = {
      name: 'recorder',
      hotUpdate: {
        order: 'post',
        handler(this: { environment: Environment }, { modules }: HotUpdate) {
          const ids = modules.map(({ id }) => id!.replace(`${root.replaceAll('\\', '/')}/src/`, ''))
          updates.set(this.environment.name, ids)
        }
      }
    }
    const createServer = CREATE_SERVERS[process.env.TEST_VITE_TYPE || 'vite8']
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      appType: 'custom',
      server: { middlewareMode: true, ws: false, watch: null },
      plugins: [vue(), vueI18n({ include: [path(pattern)], ...options }), recorder]
    })
    cleanups.unshift(() => server.close())

    const { client, ssr } = server.environments
    const emit = async (event: 'add' | 'change' | 'unlink', name: string) => {
      updates.clear()
      server.watcher.emit(event, isAbsolute(name) ? name : path(name))
      const updated = () => expect([...updates.keys()].sort()).toEqual(['client', 'ssr'])
      await vi.waitFor(updated, { timeout: 10_000 })
      return Object.fromEntries(updates)
    }
    // the names of the locale files in the bundle of an environment
    const loadBundle = async (environment = client) => {
      const { code } = (await environment.transformRequest(BUNDLE))!
      const names = [...code.matchAll(/\/src\/locales\/([^"'?]+)/g)].map(([, name]) => name)
      return [...new Set(names)].sort()
    }
    for (const environment of [client, ssr]) {
      await environment.transformRequest('/src/main.js')
      for (const name of Object.keys(files)) {
        await environment.transformRequest(`/src/locales/${name}`)
      }
      if (!main) await loadBundle(environment)
    }
    return { ...project, client, ssr, emit, loadBundle }
  }

  // the bundle is loaded again, which reloads the page
  const RELOADED = { client: [BUNDLE], ssr: [BUNDLE] }
  const NOTHING = { client: [], ssr: [] }

  test.each([{ hmr: true }, { hmr: false }])('an added file, %o', async options => {
    const { ssr, write, emit, loadBundle } = await start(
      { 'en.json': '{ "hello": "hi" }' },
      options
    )
    write('it.json', '{ "hello": "ciao" }')
    expect(await emit('add', 'it.json')).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json', 'it.json'])
    expect(await loadBundle(ssr)).toEqual(['en.json', 'it.json'])
  })

  test.each(['fr.json', 'fr.yaml', 'fr.json5', 'fr.js', 'fr.ts'])(
    'a removed file: %s',
    async name => {
      const content = /[jt]s$/.test(name) ? 'export default { hello: "a" }' : '{ "hello": "a" }'
      const { remove, emit, loadBundle } = await start({ 'en.json': '{}', [name]: content })
      remove(name)
      // without the module of the file, which cannot be loaded anymore
      expect(await emit('unlink', name)).toEqual(RELOADED)
      expect(await loadBundle()).toEqual(['en.json'])
    }
  )

  test('a renamed file reloads the page once', async () => {
    const { path, emit, loadBundle } = await start({ 'en.json': '{}', 'fr.yaml': 'hello: a' })
    fs.renameSync(path('fr.yaml'), path('pt.yaml'))
    expect(await emit('unlink', 'fr.yaml')).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json', 'pt.yaml'])
    const { client, ssr } = await emit('add', 'pt.yaml')
    expect([...client, ...ssr]).not.toContain(BUNDLE)
  })

  test('a file that is removed and written again keeps the page', async () => {
    const { emit } = await start({ 'en.json': '{ "hello": "hi" }' })
    // the file is back when the events come
    const { client } = await emit('unlink', 'en.json')
    expect(client).toEqual(['locales/en.json'])
    expect((await emit('add', 'en.json')).client).toEqual(['locales/en.json'])
  })

  test('the first file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    cleanups.push(() => warn.mockRestore())
    const { write, emit, loadBundle } = await start({})
    expect(warn.mock.calls.flat().join()).toContain('no locale resources match')
    write('en.json', '{ "hello": "hi" }')
    expect(await emit('add', 'en.json')).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json'])
  })

  test('an empty file is added when it has messages, as editors create it empty', async () => {
    const { write, emit, loadBundle } = await start({ 'en.json': '{ "hello": "hi" }' })
    write('it.json', '')
    expect(await emit('add', 'it.json')).toEqual(NOTHING)
    // also if another file is added in the meantime
    write('pt.json', '{ "hello": "ola" }')
    expect(await emit('add', 'pt.json')).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json', 'pt.json'])
    write('it.json', '{ "hello": "ciao" }')
    expect(await emit('change', 'it.json')).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json', 'it.json', 'pt.json'])
  })

  test.each(['.en.json.swp', '4913', 'README.md', '.it.json', 'draft/it.json', '../it.json'])(
    'a file that is not a resource: %s',
    async name => {
      const exclude = ['**/draft/**']
      const { write, remove, emit } = await start({ 'en.json': '{}' }, { exclude })
      write(name, '{ "hello": "ciao" }')
      expect(await emit('add', name)).toEqual(NOTHING)
      remove(name)
      expect(await emit('unlink', name)).toEqual(NOTHING)
    }
  )

  test('a file that `onlyLocales` leaves out', async () => {
    const { write, emit, loadBundle } = await start(
      { 'en.json': '{ "hello": "hi" }' },
      { onlyLocales: 'en' }
    )
    write('it.json', '{ "hello": "ciao" }')
    await emit('add', 'it.json')
    expect(await loadBundle()).toEqual(['en.json'])
    expect(await emit('change', 'it.json')).toEqual(NOTHING)
  })

  test('a removed file that is imported directly updates the modules that import it', async () => {
    const files = { 'en.json': '{}', 'fr.yaml': 'hello: a' }
    const { remove, emit } = await start(files, { main: "import './locales/fr.yaml'\n" })
    remove('fr.yaml')
    expect(await emit('unlink', 'fr.yaml')).toEqual({ client: ['main.js'], ssr: ['main.js'] })
  })

  // Vite watches the real path of a file behind a link, which `include` does not match
  test.each(['**', 'linked/**'])('files behind a symbolic link, %s', async pattern => {
    const shared = createProject({ 'en.json': '{}', 'fr.yaml': 'hello: a' })
    const { emit, loadBundle } = await start({}, { links: { linked: shared.path('') }, pattern })
    expect(await loadBundle()).toEqual(['en.json', 'fr.yaml'])
    shared.remove('fr.yaml')
    expect(await emit('unlink', shared.path('fr.yaml'))).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json'])
    shared.write('it/common.yaml', 'hello: ciao')
    expect(await emit('add', shared.path('it/common.yaml'))).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json', 'it/common.yaml'])
  })

  test('the first file behind a symbolic link', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    cleanups.push(() => warn.mockRestore())
    const shared = createProject({ 'README.md': '# Locales' })
    const links = { linked: shared.path('') }
    const { emit, loadBundle } = await start({}, { links, pattern: 'linked/**' })
    shared.write('en.json', '{ "hello": "hi" }')
    expect(await emit('add', shared.path('en.json'))).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json'])
  })

  test('files behind links with the same names as their targets', async () => {
    const a = createProject({ 'a/en.json': '{}' })
    const b = createProject({ 'b/en.json': '{}' })
    const { emit } = await start({}, { links: { a: a.path('a'), b: b.path('b') } })
    a.write('a/it.json', '{ "hello": "ciao" }')
    expect(await emit('add', a.path('a/it.json'))).toEqual(RELOADED)
    b.write('b/it.json', '{ "hello": "ciao" }')
    expect(await emit('add', b.path('b/it.json'))).toEqual(RELOADED)
  })

  // such a pattern also matches files in `node_modules`, which are not searched each time
  test('with a pattern of the whole project', async () => {
    const pattern = '../../**/locales/*.json'
    const { write, emit, loadBundle } = await start({ 'en.json': '{}' }, { pattern })
    write('../../node_modules/shared/src/locales/fr.json', '{}')
    expect(await emit('change', 'en.json')).toMatchObject({ client: ['locales/en.json'] })
    write('it.json', '{ "hello": "ciao" }')
    expect(await emit('add', 'it.json')).toEqual(RELOADED)
    expect(await loadBundle()).toEqual(['en.json', 'fr.json', 'it.json'])
    expect((await emit('change', 'en.json')).client).toEqual(['locales/en.json'])
    expect(await loadBundle()).toEqual(['en.json', 'fr.json', 'it.json'])
  })
})

describe.skipIf(isTestFramework('vite'))('locale files changed on webpack and rspack', () => {
  const FILES = { 'en.json': '{ "hello": "hello-en" }', 'fr.yaml': 'hello: hello-fr' }
  const POLL = { timeout: 10_000 }

  function createCompiler(root: string, include: string[]): Compiler {
    fs.writeFileSync(join(root, 'src/main.js'), `${IMPORT_BUNDLE}export default messages\n`)
    const rspackLike = isTestFramework('rspack')
    const compile = (rspackLike ? rspack : webpack) as unknown as (options: object) => Compiler
    return compile({
      mode: 'development',
      devtool: false,
      context: root,
      entry: './src/main.js',
      output: { path: join(root, 'dist'), filename: 'bundle.js' },
      plugins: [(rspackLike ? rspackPlugin : webpackPlugin)({ include })]
    })
  }

  // Start a watch mode. The function that this returns gets the locales of the last build
  async function watch(root: string, include: string[]) {
    const compiler = createCompiler(root, include)
    let locales = ''
    const watching = compiler.watch({ poll: 50, aggregateTimeout: 50 }, (err, stats) => {
      const code = fs.readFileSync(join(root, 'dist/bundle.js'), 'utf8')
      const found = [...code.matchAll(/hello-(\w+)/g)].map(([, locale]) => locale)
      locales = err || stats?.hasErrors() ? 'error' : [...new Set(found)].sort().join()
    })
    cleanups.unshift(() => new Promise<void>(resolve => watching.close(() => resolve())))
    await expect.poll(() => locales, POLL).toBe('en,fr')
    // let the watcher start before the changes
    await new Promise(resolve => setTimeout(resolve, 500))
    return () => locales
  }

  test('are in the next build of the watch mode', { timeout: 60_000 }, async () => {
    const { root, write, remove, include } = createProject(FILES)
    const locales = await watch(root, include)
    // an unsaved file and an empty new file of an editor
    write('#it.json#', '{ "hello": "hel')
    write('pt.json', '')
    write('it.json', '{ "hello": "hello-it" }')
    await expect.poll(locales, POLL).toBe('en,fr,it')
    write('pt.json', '{ "hello": "hello-pt" }')
    await expect.poll(locales, POLL).toBe('en,fr,it,pt')
    remove('fr.yaml')
    await expect.poll(locales, POLL).toBe('en,it,pt')
  })

  test('behind a symbolic link in node_modules', { timeout: 60_000 }, async () => {
    const { root } = createProject({})
    const shared = createProject(FILES)
    fs.mkdirSync(join(root, 'node_modules/@my'), { recursive: true })
    fs.symlinkSync(shared.root, join(root, 'node_modules/@my/locales'), 'junction')
    const locales = await watch(root, [join(root, 'node_modules/@my/*/src/locales/**')])
    shared.write('it/common.json', '{ "hello": "hello-it" }')
    await expect.poll(locales, POLL).toBe('en,fr,it')
    shared.remove('fr.yaml')
    await expect.poll(locales, POLL).toBe('en,it')
  })

  test(
    'behind a symbolic link to a package, in the locale folder',
    { timeout: 60_000 },
    async () => {
      const { root, include } = createProject({ 'en.json': FILES['en.json'] })
      const shared = createProject({ 'fr.yaml': FILES['fr.yaml'] })
      // its folder is not watched, so it is searched in each build
      shared.write('node_modules/dep/README.md', '')
      fs.symlinkSync(shared.path(''), join(root, 'src/locales/shared'), 'junction')
      const locales = await watch(root, include)
      shared.write('it.json', '{ "hello": "hello-it" }')
      fs.appendFileSync(join(root, 'src/main.js'), 'console.log(1)\n')
      await expect.poll(locales, POLL).toBe('en,fr,it')
      shared.remove('fr.yaml')
      await expect.poll(locales, POLL).toBe('en,it')
    }
  )

  // webpack reads all files of a watched folder, also those of a `node_modules` folder in it
  test.each([
    ['packages/*/locales/**', ['packages/core/locales', 'packages/ui/locales']],
    ['packages/**/en.json', ['packages/core/locales', 'packages/ui/locales']],
    ['packages/core/**/en.json', ['packages/core']]
  ])('the watched folders of %s', { timeout: 60_000 }, async (pattern, folders) => {
    const { root } = createProject({})
    const shared = createProject({})
    for (const dir of ['core/locales', 'ui', 'ui/locales', 'ui/node_modules/dep']) {
      shared.write(`../../packages/${dir}/en.json`, '{}')
    }
    const compiler = createCompiler(root, [join(shared.root, pattern)])
    const stats = await new Promise<Stats>(resolve => compiler.run((_, stats) => resolve(stats!)))
    const watched = [...stats.compilation.contextDependencies].filter(dir =>
      dir.includes(basename(shared.root))
    )
    expect(watched.sort()).toEqual(folders.map(dir => shared.path(`../../${dir}`)))
  })

  // the project folder is not watched, as each build changes it
  test.each(['**/locales/*.{json,yaml}', '**/{en,fr,it,pt}.{json,yaml}'])(
    'with a pattern of the whole project, %s',
    { timeout: 60_000 },
    async pattern => {
      const { root, write, remove } = createProject(FILES)
      const locales = await watch(root, [join(root, pattern)])
      write('it.json', '{ "hello": "hello-it" }')
      await expect.poll(locales, POLL).toBe('en,fr,it')
      remove('fr.yaml')
      await expect.poll(locales, POLL).toBe('en,it')
      write('fr.yaml', FILES['fr.yaml'])
      await expect.poll(locales, POLL).toBe('en,fr,it')
      // a file in a new folder is in the next build
      write('../other/locales/pt.json', '{ "hello": "hello-pt" }')
      fs.appendFileSync(join(root, 'src/main.js'), 'console.log(1)\n')
      await expect.poll(locales, POLL).toBe('en,fr,it,pt')
    }
  )
})
