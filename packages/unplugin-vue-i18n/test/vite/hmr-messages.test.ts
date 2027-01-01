import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { createServer as createServer6 } from 'rollup-vite'
import { createServer as createServer8 } from 'vite'
import { createServer as createServer7 } from 'vite7'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import vueI18n from '../../src/vite'

import type { PluginOptions } from '../../src/types'

type HotChannel = { send: (...args: unknown[]) => unknown }
type HmrPayload = { type?: string; updates?: { path: string }[] }
type Environment = {
  hot: HotChannel
  transformRequest: (url: string) => Promise<{ code: string } | null>
}
type DevServer = {
  listen: () => Promise<unknown>
  close: () => Promise<void>
  ssrLoadModule: (url: string) => Promise<Record<string, unknown>>
  watcher: { emit: (event: string, path: string) => void }
  environments: { client: Environment; ssr: Environment }
}

const CREATE_SERVERS = {
  vite6: createServer6,
  vite7: createServer7,
  vite8: createServer8
} as unknown as Record<string, (config: object) => Promise<DevServer>>

const LOCALES: Record<string, string> = {
  'en.json': '{ "hello": "hello" }',
  'en.json5': '{ json5: "json5" }',
  'en.yaml': 'yaml: yaml',
  'en.js': 'export default { js: "js" }',
  'en.ts': 'export default { ts: "ts" }',
  'dynamic.ts': 'export default async () => ({ dynamic: "dynamic" })',
  'named.ts': 'export const other = { other: "other" }\nexport default { named: "named" }',
  'named-type.ts': 'export type Named = { named: string }\nexport default { named: "named" }',
  'shared.json5': '{ shared: "shared" }',
  'import.ts': "import shared from './shared.json5'\nexport default { ...shared }",
  'import-dynamic.ts':
    "const { default: shared } = await import('./shared.json5')\nexport default { ...shared }",
  'import-glob.ts':
    "const files = import.meta.glob('./shared*.{json5,ts}', { eager: true, import: 'default' })\nexport default { ...files['./shared.json5'] }",
  'import-helper.ts': "import { base } from '../helper'\nexport default { ...base }",
  'import-indirect.ts':
    "import glob from './import-glob'\nimport helper from './import-helper'\nexport default { ...glob, ...helper }",
  'import-type.ts': "import type shared from './shared.json5'\nexport default {} as typeof shared",
  'import-typeof.ts': "import shared from './shared.json5'\nexport default {} as typeof shared",
  'import-text.yaml': "text: I don't import shared from './shared.json5'"
}
const IMPORT_SHARED = "import shared from '@/locales/shared.json5'"
const BLOCKS = ['Block', 'NoImport', 'TypeImport']
const blockUrl = (name: string) => `/src/${name}.vue?vue&type=i18n&index=0&lang.ts`
const block = (imports: string, messages = 'export default { ...shared }') => `
<template><p /></template>
<i18n lang="ts">
${imports}
${messages}
</i18n>
`
const FILES = Object.keys(LOCALES)
// the modules of a page that imports the bundle, which imports the JSON and YAML files as its own modules, and all files
const MODULES = FILES.flatMap(name =>
  /\.[jt]s$/.test(name) ? [name] : [name, `${name}?intlify-messages`]
)
const BUNDLE = '\0@intlify/unplugin-vue-i18n/messages'

function write(path: string, content: string) {
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, content, 'utf8')
}

// A locale module accepts its own update on the dev server. What it does with the update on the page is
// tested in `hmr-client.test.ts` and in the e2e test
describe('HMR of locale messages', () => {
  const cleanups: (() => unknown)[] = []

  beforeEach(() => {
    // the bundle leaves out the JS / TS files, and warns about them
    const spyConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    cleanups.push(() => spyConsoleWarn.mockRestore())
  })

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup()
  })

  // a dev server with a page that imports the bundle, and has loaded `modules`
  async function start(
    options: PluginOptions = {},
    config: {
      base?: string
      server?: object
      experimental?: object
      modules?: string[]
      // the options of another instance of the plugin
      other?: PluginOptions
      // the folder of another server
      root?: string
    } = {}
  ) {
    const root =
      config.root ?? fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-hmr-')))
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
    for (const [name, content] of Object.entries(LOCALES)) {
      write(join(root, 'src/locales', name), content)
    }
    write(
      join(root, 'src/main.ts'),
      "import messages from '@intlify/unplugin-vue-i18n/messages'\nexport default messages\n"
    )
    write(join(root, 'src/Block.vue'), block(IMPORT_SHARED))
    write(join(root, 'src/NoImport.vue'), block(''))
    write(join(root, 'src/OnlyObject.vue'), block('', '{ en: { a: "a" }, ja: { a: "a" } }'))
    write(
      join(root, 'src/TypeImport.vue'),
      block(
        "import type shared from '@/locales/shared.json5'",
        'export default {} as typeof shared'
      )
    )
    write(
      join(root, 'src/helper.ts'),
      "import './store'\nimport shared from './locales/shared.json5'\nexport const base = { ...shared }\n"
    )
    write(join(root, 'src/store.ts'), 'import.meta.hot.accept()\n')
    // the bundle does not import these
    write(
      join(root, 'src/scripts.ts'),
      ['import', 'import-dynamic', 'import-indirect', 'import-type', 'import-typeof']
        .map(name => `import './locales/${name}'\n`)
        .join('')
    )

    // these import the blocks and accept the updates, as `@vitejs/plugin-vue` does in the code of the SFC
    for (const name of BLOCKS) {
      write(join(root, `src/${name}.ts`), `import '${blockUrl(name)}'\nimport.meta.hot.accept()\n`)
    }

    const createServer = CREATE_SERVERS[process.env.TEST_VITE_TYPE || 'vite8']
    const server = await createServer({
      root,
      base: config.base,
      experimental: config.experimental,
      configFile: false,
      logLevel: 'silent',
      resolve: { alias: { '@': join(root, 'src') } },
      // the tests emit the events of the watcher
      server: { port: 0, strictPort: false, watch: null, ...config.server },
      plugins: [
        vue(),
        vueI18n({
          include: [join(root, 'src/locales/**/*.{json,json5,yaml,js,ts}')],
          allowDynamic: true,
          hmr: true,
          ...options
        }),
        ...(config.other ? [vueI18n(config.other)] : [])
      ]
    })
    cleanups.unshift(() => server.close())
    // the bundled dev server would build the page here, and the tests only need the code of the modules
    if (!config.experimental) await server.listen()

    const { client, ssr } = server.environments
    const load = async (environment: Environment, url: string) =>
      (await environment.transformRequest(url))?.code ?? ''
    const { modules = MODULES } = config
    const loadAll = async (environment: Environment) => {
      await load(environment, '/src/main.ts')
      const bundle = await load(environment, BUNDLE)
      const locales = await Promise.all(
        modules.map(name => load(environment, `/src/locales/${name}`))
      )
      return { bundle, locales: Object.fromEntries(modules.map((name, i) => [name, locales[i]])) }
    }

    // the HMR payloads that the server sends to the page for a change to a file, by its path from the locale files
    async function hmrFor(name: string, event = 'change', timeout = 5000): Promise<string[]> {
      const send = client.hot.send
      const payloads: string[] = []
      let done = () => {}
      const sent = new Promise<void>(resolve => (done = resolve))
      client.hot.send = (...args: unknown[]) => {
        const payload = args[0] as HmrPayload | undefined
        if (payload?.type === 'full-reload') payloads.push('full-reload')
        if (payload?.type === 'update') {
          payloads.push(...(payload.updates ?? []).map(update => `update ${update.path}`))
        }
        if (payloads.length > 0) done()
        return send.apply(client.hot, args)
      }
      try {
        server.watcher.emit(event, join(root, 'src/locales', name))
        await Promise.race([sent, new Promise(resolve => setTimeout(resolve, timeout))])
      } finally {
        client.hot.send = send
      }
      return payloads
    }

    return {
      root,
      client: await loadAll(client),
      loadClient: (url: string) => load(client, url),
      loadSsr: () => loadAll(ssr),
      // what the page gets from the bundle on the server
      renderSsr: async () => JSON.stringify((await server.ssrLoadModule('/src/main.ts')).default),
      edit: (name: string, content: string) => write(join(root, 'src/locales', name), content),
      remove: (name: string) => fs.rmSync(join(root, 'src/locales', name)),
      hmrFor
    }
  }

  // the modules that import the HMR code
  const hotModules = ({ bundle, locales }: { bundle: string; locales: Record<string, string> }) =>
    Object.entries({ bundle, ...locales })
      .filter(([, code]) => code.includes('unplugin-vue-i18n/hmr'))
      .map(([name]) => name)

  test('the modules of a locale file accept their own update, unless it has other exports', async () => {
    const { client, hmrFor } = await start()
    const others = ['dynamic.ts', 'named.ts']
    const imported = ['shared.json5', 'import-glob.ts', 'import-helper.ts']
    expect(hotModules(client)).toEqual([
      'bundle',
      ...MODULES.filter(name => !others.includes(name))
    ])
    for (const name of FILES) {
      if ([...others, ...imported].includes(name)) continue
      const modules = MODULES.filter(module => module.startsWith(`${name}?`) || module === name)
      expect((await hmrFor(name)).sort()).toEqual(
        modules.map(module => `update /src/locales/${module}`)
      )
    }
    for (const name of others) expect(await hmrFor(name)).toEqual(['full-reload'])
  })

  test('the page is not reloaded for a locale file that only the bundle imports', async () => {
    const modules = MODULES.filter(name => name.includes('?'))
    const { hmrFor } = await start({}, { modules })
    for (const module of modules) {
      expect(await hmrFor(module.split('?')[0])).toEqual([`update /src/locales/${module}`])
    }
  })

  test('the page is not reloaded for an added file that the bundle does not have', async () => {
    const { edit, hmrFor } = await start()
    // a file that is not in `include`, and one in a format that the bundle leaves out
    for (const name of ['../package.json', 'new/en.ts']) {
      edit(name, '{}')
      expect(await hmrFor(name, 'add', 300)).toEqual([])
    }
  })

  test.each([true, undefined])(
    'the page is not reloaded for a file that `onlyLocales` leaves out, with `hmr: %s`',
    async hmr => {
      const { edit, remove, hmrFor } = await start({ hmr, onlyLocales: 'en' }, { modules: [] })
      expect(await hmrFor('shared.json5', 'change', 300)).toEqual([])
      edit('new/de.json', '{ "new": "new" }')
      expect(await hmrFor('new/de.json', 'add', 300)).toEqual([])
      remove('new/de.json')
      expect(await hmrFor('new/de.json', 'unlink', 300)).toEqual([])
      expect(await hmrFor('en.json')).toHaveLength(1)
    }
  )

  // Vite has no module of the link, but of the file, for which it gets another event
  test('the page is not reloaded for the event of a symbolic link to a locale file that changes', async () => {
    const { hmrFor } = await start()
    expect(await hmrFor('link/en.json', 'change', 300)).toEqual([])
  })

  test('the page is reloaded with a new bundle if a locale file is added or deleted', async () => {
    const { loadClient, renderSsr, edit, remove, hmrFor } = await start()
    const importsNew = async () => (await loadClient(BUNDLE)).includes('/new/en.json')
    expect(await renderSsr()).not.toContain('"static":"new"')
    edit('new/en.json', '{ "new": "new" }')
    expect(await hmrFor('new/en.json', 'add')).toContain('full-reload')
    expect(await importsNew()).toBe(true)
    await expect.poll(renderSsr).toContain('"static":"new"')
    remove('new/en.json')
    expect(await hmrFor('new/en.json', 'unlink')).toContain('full-reload')
    expect(await importsNew()).toBe(false)
    await expect.poll(renderSsr).not.toContain('"static":"new"')
  })

  // Vite analyzes the imports of the other files, and prepends the base to them
  test('a `.json` file imports the HMR code from the base', async () => {
    const { client } = await start({}, { base: '/app/' })
    const code = client.locales['en.json']
    expect(code).toContain('from "/app/@vite/client"')
    // Vite 8.4 and later serve it with `server.fs.strict: 'extended'`, as the id starts with `\0`
    expect(code).toContain('from "/app/@id/__x00__@intlify/unplugin-vue-i18n/hmr"')
    expect(code).toContain('__intlifyCreateHotContext("/src/locales/en.json")')
    expect(client.locales['en.json?intlify-messages']).toContain(
      '__intlifyCreateHotContext("/src/locales/en.json?intlify-messages")'
    )
  })

  test('the locale files and `<i18n>` blocks that import a changed file are also updated', async () => {
    // the import can also come from `transformI18nBlock`
    const { loadClient, hmrFor } = await start({
      transformI18nBlock: source => {
        const code = String(source)
        return code.includes('import') ? code : `${IMPORT_SHARED}\n${code}`
      }
    })
    const blocks = BLOCKS.flatMap(name => [`/src/${name}.ts`, blockUrl(name)])
    for (const url of ['/src/scripts.ts', '/src/helper.ts', ...blocks]) await loadClient(url)
    const updates = (await hmrFor('shared.json5')).map(update => update.replace(/\?import$/, ''))
    // not the files that import only the types
    expect(updates.sort()).toEqual(
      [
        ...[
          'shared.json5',
          'shared.json5?intlify-messages',
          'import.ts',
          'import-dynamic.ts',
          'import-glob.ts',
          'import-helper.ts',
          'import-indirect.ts'
        ].map(name => `/src/locales/${name}`),
        '/src/Block.ts',
        '/src/NoImport.ts'
      ]
        .map(path => `update ${path}`)
        .sort()
    )
  })

  test('the locale files that import an updated locale file are also updated', async () => {
    const { loadClient, hmrFor } = await start()
    for (const name of ['scripts', 'helper', 'store']) await loadClient(`/src/${name}.ts`)
    const updates = (...names: string[]) => names.map(name => `update /src/locales/${name}`)

    // the change of another module that the locale file imports
    expect(await hmrFor('../helper.ts')).toEqual(updates('import-helper.ts', 'import-indirect.ts'))
    // but not of one that accepts the update itself
    expect(await hmrFor('../store.ts')).toEqual(['update /src/store.ts'])
    // a file that the glob of the locale file matches is added or removed
    for (const event of ['add', 'unlink']) {
      expect(await hmrFor('shared-2.ts', event)).toEqual(
        updates('import-glob.ts', 'import-indirect.ts')
      )
    }
  })

  test('the page is not reloaded for an `<i18n>` block that nothing imports any longer', async () => {
    const { loadClient, edit, hmrFor } = await start()
    for (const url of ['/src/Block.ts', blockUrl('Block')]) await loadClient(url)
    edit('../Block.ts', 'import.meta.hot.accept()\n')
    await hmrFor('../Block.ts')
    await loadClient('/src/Block.ts')
    expect(await hmrFor('shared.json5')).not.toContain('full-reload')
  })

  // Vite does not call `hotUpdate` for it, so the page finds the importing files itself
  test.skipIf(['vite6', 'vite7'].includes(process.env.TEST_VITE_TYPE ?? ''))(
    'the bundled dev server registers the imports of a locale file and an `<i18n>` block on the page',
    async () => {
      const { client, loadClient, edit } = await start({}, { experimental: { bundledDev: true } })
      const importsOf = (code: string) => code.match(/^\w+SetImports\("[^"]+", (.+)\)$/m)?.[1]
      const shared = /^\["[^"]*\/src\/locales\/shared\.json5"\]$/
      expect(importsOf(client.locales['import.ts'])).toMatch(shared)
      // without the alias, as only the bundler resolves it
      edit('../Block.vue', block("import shared from './locales/shared.json5'"))
      expect(importsOf(await loadClient(blockUrl('Block')))).toMatch(shared)
      expect(importsOf(client.locales['import-type.ts'])).toBe('[]')
      // only a message that looks like an import
      expect(importsOf(client.locales['import-text.yaml'])).toBeUndefined()
    }
  )

  test('an `<i18n>` block can have only the object of the messages', async () => {
    const { loadClient } = await start()
    expect(await loadClient(blockUrl('OnlyObject'))).toContain('"static": "a"')
  })

  test('the page is reloaded without the option', async () => {
    const { client, hmrFor } = await start({ hmr: undefined }, { modules: FILES })
    expect(hotModules(client)).toEqual([])
    // the bundle inlines the locale files
    expect(client.bundle).toContain('hello')
    expect(await hmrFor('en.json')).toEqual(['full-reload'])
    expect(await hmrFor('en.yaml')).toEqual(['full-reload'])
  })

  test('the query of the files of the bundle does nothing without the option', async () => {
    const { loadClient, edit } = await start({ hmr: undefined }, { modules: FILES })
    // a file that is not in `include`
    edit('../other.json', '{ "text": "text" }')
    const load = (query: string) => loadClient(`/src/other.json?${query}`)
    expect(await load('intlify-messages')).toBe(await load('other'))
  })

  test.each([
    [true, 'update /src/other/fr.ts'],
    [undefined, 'full-reload']
  ])('a file of another instance of the plugin, with `hmr: %s`', async (hmr, expected) => {
    const { renderSsr, loadClient, edit, hmrFor } = await start(
      {},
      { other: { include: ['**/src/other/**'], hmr } }
    )
    // only the instance of the bundle compiles the files of the bundle
    expect(await renderSsr()).toContain('"static":"hello"')
    edit('../other/fr.ts', "import en from '../locales/en.json5'\nexport default { ...en }")
    edit('../other.ts', "import './other/fr'\n")
    for (const url of ['/src/other.ts', '/src/other/fr.ts']) await loadClient(url)
    expect(await hmrFor('en.json5')).toContain(expected)
  })

  test('the locale files of another dev server do not matter', async () => {
    const { root } = await start({ hmr: undefined }, { modules: FILES })
    const modules = ['shared.json5', 'shared.json5?intlify-messages']
    const { loadClient, hmrFor } = await start(
      { include: ['**/locales/shared.json5'] },
      { root, modules }
    )
    // this file imports `shared.json5`, and is a locale file only on the first server
    for (const url of ['/src/scripts.ts', '/src/locales/import.ts']) await loadClient(url)
    expect((await hmrFor('shared.json5')).sort()).toEqual(
      modules.map(name => `update /src/locales/${name}`)
    )
  })

  // vue-i18n has the hook only in development
  test('the page is reloaded on a dev server with `NODE_ENV=production`', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    cleanups.push(() => vi.unstubAllEnvs())
    const { client, hmrFor } = await start({}, { modules: FILES })
    expect(hotModules(client)).toEqual([])
    expect(await hmrFor('en.json')).toEqual(['full-reload'])
  })

  test('no HMR code with `server.hmr: false`, which Vitest sets', async () => {
    const { client } = await start({}, { server: { hmr: false }, modules: FILES })
    expect(hotModules(client)).toEqual([])
  })

  // the bundle imports the locale files for SSR too, so that a change reaches it
  test('no HMR code for SSR, which gets the new messages after a change', async () => {
    const { loadSsr, renderSsr, edit, hmrFor } = await start()
    expect(await renderSsr()).toContain('"static":"hello"')
    expect(hotModules(await loadSsr())).toEqual([])
    edit('en.json', '{ "hello": "changed" }')
    expect(await hmrFor('en.json')).not.toContain('full-reload')
    expect(await renderSsr()).toContain('"static":"changed"')
  })
})
