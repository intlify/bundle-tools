import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { createServer as createServer6 } from 'rollup-vite'
import { createServer as createServer8 } from 'vite'
import { afterEach, describe, expect, test, vi } from 'vitest'
import vueI18n from '../src/vite'
import { bundleAndRun, getCurrentTestBundler, isTestFramework } from './utils'

import type { PluginOptions } from '../src/types'

type HotChannel = { send: (...args: unknown[]) => unknown }
type HmrPayload = { type?: string; updates?: { path: string }[] }
type Environment = {
  hot: HotChannel
  transformRequest: (url: string) => Promise<{ code: string } | null>
}
type DevServer = {
  listen: () => Promise<unknown>
  close: () => Promise<void>
  watcher: { emit: (event: string, path: string) => void }
  environments: { client: Environment; ssr: Environment }
}

const CREATE_SERVERS = {
  vite6: createServer6,
  vite8: createServer8
} as unknown as Record<string, (config: object) => Promise<DevServer>>

const LOCALES: Record<string, string> = {
  'en.json': '{ "hello": "hello" }',
  'en.json5': '{ json5: "json5" }',
  'en.yaml': 'yaml: yaml',
  'en.js': 'export default { js: "js" }',
  'en.ts': 'export default { ts: "ts" }',
  'dynamic.ts': 'export default async () => ({ dynamic: "dynamic" })',
  'shared.json5': '{ shared: "shared" }',
  'import.ts': "import shared from './shared.json5'\nexport default { ...shared }",
  'import-dynamic.ts':
    "const { default: shared } = await import('./shared.json5')\nexport default { ...shared }",
  'import-glob.ts':
    "const files = import.meta.glob('./shared*.json5', { eager: true, import: 'default' })\nexport default { ...files['./shared.json5'] }",
  'import-helper.ts': "import { base } from '../helper'\nexport default { ...base }",
  'import-indirect.ts':
    "import glob from './import-glob'\nimport helper from './import-helper'\nexport default { ...glob, ...helper }",
  'import-type.ts': "import type shared from './shared.json5'\nexport default {} as typeof shared",
  'import-typeof.ts': "import shared from './shared.json5'\nexport default {} as typeof shared",
  'import-text.yaml': "text: I don't import shared from './shared.json5'",
  // `include` does not match the file that this one imports
  'import-outside.ts': "import outside from '../outside.json'\nexport default { ...outside }"
}
const IMPORT_SHARED = "import shared from '@/locales/shared.json5'"
const block = (imports: string, messages = '{ ...shared }') => `<template><p /></template>
<i18n lang="ts" locale="en">
${imports}
export default ${messages}
</i18n>
`
const BLOCKS = ['Block', 'NoImport', 'TypeImport']
const blockUrl = (name: string) => `/src/${name}.vue?vue&type=i18n&index=0&lang.ts`
const BUNDLE = '\0@intlify/unplugin-vue-i18n/messages'

function write(path: string, content: string) {
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, content, 'utf8')
}

// A locale module accepts its own update on the dev server. What it does with the update on the page is
// tested in `hmr-client.test.ts` and in the e2e test
describe.skipIf(!isTestFramework('vite'))('HMR of locale messages', () => {
  const cleanups: (() => unknown)[] = []

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup()
  })

  // a dev server with a page that imports the bundle, which imports all the locale files
  async function start(
    options: PluginOptions = {},
    config: { base?: string; server?: object; experimental?: object } = {}
  ) {
    const root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-hmr-')))
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
    for (const [name, content] of Object.entries(LOCALES)) {
      write(join(root, 'src/locales', name), content)
    }
    write(
      join(root, 'src/main.ts'),
      "import messages from '@intlify/unplugin-vue-i18n/messages'\nconsole.log(messages)\n"
    )
    write(
      join(root, 'src/helper.ts'),
      "import './store'\nimport shared from './locales/shared.json5'\nexport const base = { ...shared }\n"
    )
    write(join(root, 'src/store.ts'), 'import.meta.hot.accept()\n')
    write(join(root, 'src/outside.json'), '{ "outside": "outside" }')
    write(join(root, 'src/Block.vue'), block(IMPORT_SHARED))
    write(join(root, 'src/NoImport.vue'), block(''))
    write(
      join(root, 'src/TypeImport.vue'),
      block("import type shared from '@/locales/shared.json5'", '{} as typeof shared')
    )
    // `junction` needs no privileges on Windows
    write(join(root, 'linked/linked.yaml'), 'linked: linked')
    fs.symlinkSync(join(root, 'linked'), join(root, 'src/locales/linked'), 'junction')
    write(
      join(root, 'src/locales/import-linked.ts'),
      "import linked from './linked/linked.yaml'\nexport default { ...linked }"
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
      server: { port: 0, strictPort: false, ...config.server },
      plugins: [
        vue(),
        vueI18n({ include: [join(root, 'src/locales/**')], allowDynamic: true, ...options })
      ]
    })
    cleanups.unshift(() => server.close())
    // the bundled dev server would build the page here, and the tests only need the code of the modules
    if (!config.experimental) await server.listen()

    const { client, ssr } = server.environments
    const load = async (environment: Environment, url: string) =>
      (await environment.transformRequest(url))?.code ?? ''
    const names = Object.keys(LOCALES)
    const loadAll = async (environment: Environment) => {
      await load(environment, '/src/main.ts')
      const bundle = await load(environment, BUNDLE)
      const locales = await Promise.all(
        names.map(name => load(environment, `/src/locales/${name}`))
      )
      return { bundle, locales: Object.fromEntries(names.map((name, i) => [name, locales[i]])) }
    }

    // the HMR payloads that the server sends to the page for a change to a file, by its path from the locale files
    async function hmrFor(name: string, event = 'change'): Promise<string[]> {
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
        await Promise.race([sent, new Promise(resolve => setTimeout(resolve, 5000))])
      } finally {
        client.hot.send = send
      }
      return payloads
    }

    return {
      client: await loadAll(client),
      loadClient: (url: string) => load(client, url),
      loadSsr: () => loadAll(ssr),
      edit: (name: string, content: string) => write(join(root, 'src/locales', name), content),
      hmrFor
    }
  }

  // the modules that import the HMR code
  const hotModules = ({ bundle, locales }: { bundle: string; locales: Record<string, string> }) =>
    Object.entries({ bundle, ...locales })
      .filter(([, code]) => code.includes('unplugin-vue-i18n/hmr'))
      .map(([name]) => name)

  test('a locale file accepts its own update, unless it exports a function', async () => {
    const { client, hmrFor } = await start()
    const names = Object.keys(LOCALES).filter(name => name !== 'dynamic.ts')
    expect(hotModules(client)).toEqual(['bundle', ...names])
    const imported = ['shared.json5', 'import-glob.ts', 'import-helper.ts']
    for (const name of names.filter(name => !imported.includes(name))) {
      expect(await hmrFor(name)).toEqual([`update /src/locales/${name}`])
    }
    expect(await hmrFor('dynamic.ts')).toEqual(['full-reload'])
  })

  test('a locale file behind a symbolic link accepts its own update', async () => {
    const { loadClient, hmrFor } = await start()
    // its URL has the real path
    await loadClient('/linked/linked.yaml')
    await loadClient('/src/locales/import-linked.ts')
    expect((await hmrFor('../../linked/linked.yaml')).sort()).toEqual([
      'update /linked/linked.yaml',
      'update /src/locales/import-linked.ts'
    ])
  })

  // Vite analyzes the imports of the other files, and prepends the base to them
  test('a `.json` file imports the HMR code from the base', async () => {
    const { client } = await start({}, { base: '/app/' })
    const code = client.locales['en.json']
    expect(code).toContain('from "/app/@vite/client"')
    expect(code).toContain('from "/app/@id/__x00__@intlify/unplugin-vue-i18n/hmr"')
    expect(code).toContain('__intlifyCreateHotContext("/src/locales/en.json")')
  })

  test('an imported file that `include` does not match accepts its own update', async () => {
    const { loadClient, hmrFor } = await start()
    const url = '/src/outside.json?intlify-imported'
    expect(await loadClient(url)).toContain(`__intlifyCreateHotContext("${url}")`)
    expect((await hmrFor('../outside.json')).sort()).toEqual([
      'update /src/locales/import-outside.ts',
      `update ${url}`
    ])
  })

  test('the locale files and `<i18n>` blocks that import a changed file are also updated', async () => {
    // the import can also come from `transformI18nBlock`
    const { loadClient, hmrFor } = await start({
      transformI18nBlock: source => {
        const code = String(source)
        return code.includes('import') ? code : `${IMPORT_SHARED}\n${code}`
      }
    })
    const urls = ['/src/helper.ts', ...BLOCKS.flatMap(name => [`/src/${name}.ts`, blockUrl(name)])]
    for (const url of urls) await loadClient(url)
    const updates = (await hmrFor('shared.json5')).map(update => update.replace(/\?.*/, ''))
    // not the files that import only the types
    expect(updates.sort()).toEqual(
      [
        ...[
          'shared.json5',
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
    for (const url of ['/src/helper.ts', '/src/store.ts']) await loadClient(url)
    const updates = (...names: string[]) => names.map(name => `update /src/locales/${name}`)

    // the change of another module that the locale file imports
    expect(await hmrFor('../helper.ts')).toEqual(updates('import-helper.ts', 'import-indirect.ts'))
    // but not of one that accepts the update itself
    expect(await hmrFor('../store.ts')).toEqual(['update /src/store.ts'])
    // a file that the glob of the locale file matches is added or removed
    for (const event of ['add', 'unlink']) {
      expect(await hmrFor('shared-2.json5', event)).toEqual(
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
  test.skipIf(process.env.TEST_VITE_TYPE === 'vite6')(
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

  test('the page is reloaded with `hmr: false`', async () => {
    const { client, hmrFor } = await start({ hmr: false })
    expect(hotModules(client)).toEqual([])
    expect(await hmrFor('en.json')).toEqual(['full-reload'])
    expect(await hmrFor('en.yaml')).toEqual(['full-reload'])
  })

  test('no HMR code with `server.hmr: false`, which Vitest sets', async () => {
    const { client } = await start({}, { server: { hmr: false } })
    expect(hotModules(client)).toEqual([])
  })

  test('no HMR code for SSR', async () => {
    const { loadSsr } = await start()
    const ssr = await loadSsr()
    expect(ssr.locales['en.json']).toContain('hello')
    expect(hotModules(ssr)).toEqual([])
  })
})

describe.skipIf(isTestFramework('vite'))('`hmr` option on webpack and rspack', () => {
  test('warns that it works on Vite only', async () => {
    const spyConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const bundle = (hmr?: boolean) =>
      bundleAndRun('@intlify/unplugin-vue-i18n/messages', getCurrentTestBundler(), {
        input: './fixtures/bundle-messages.ts',
        include: [join(import.meta.dirname, './fixtures/locales/en.json5')],
        hmr
      })
    const warning = '`hmr` option works on Vite only'
    try {
      await bundle()
      expect(spyConsoleWarn).not.toHaveBeenCalledWith(expect.anything(), warning)
      await bundle(true)
      expect(spyConsoleWarn).toHaveBeenCalledWith(expect.anything(), warning)
    } finally {
      spyConsoleWarn.mockRestore()
    }
  })
})
