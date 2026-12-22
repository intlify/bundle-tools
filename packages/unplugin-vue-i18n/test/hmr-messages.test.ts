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
  'import-text.yaml': "text: I don't import shared from './shared.json5'"
}
const IMPORT_SHARED = "import shared from '@/locales/shared.json5'"
const block = (imports: string) => `<template><p /></template>
<i18n lang="ts" locale="en">
${imports}
export default { ...shared }
</i18n>
`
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
    config: { base?: string; server?: object } = {}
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
    write(join(root, 'src/Block.vue'), block(IMPORT_SHARED))
    write(join(root, 'src/NoImport.vue'), block(''))

    const createServer = CREATE_SERVERS[process.env.TEST_VITE_TYPE || 'vite8']
    const server = await createServer({
      root,
      base: config.base,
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
    await server.listen()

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

    // the HMR payloads that the server sends to the page for a change to a locale file
    async function hmrFor(name: string): Promise<string[]> {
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
        server.watcher.emit('change', join(root, 'src/locales', name))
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
    const names = Object.keys(LOCALES)
    expect(hotModules(client)).toEqual(['bundle', ...names])
    for (const name of names.filter(name => name !== 'dynamic.ts')) {
      expect(await hmrFor(name)).toEqual([`update /src/locales/${name}`])
    }
    expect(await hmrFor('dynamic.ts')).toEqual(['full-reload'])
  })

  // Vite analyzes the imports of the other files, and prepends the base to them
  test('a `.json` file imports the HMR code from the base', async () => {
    const { client } = await start({}, { base: '/app/' })
    const code = client.locales['en.json']
    expect(code).toContain('from "/app/@vite/client"')
    expect(code).toContain('from "/app/@id/__x00__@intlify/unplugin-vue-i18n/hmr"')
    expect(code).toContain('__intlifyCreateHotContext("/src/locales/en.json")')
  })

  // such a file cannot accept its own update on the page, as the importing module also has its messages
  test('a locale file that another one or an `<i18n>` block imports is registered', async () => {
    // the import can also come from `transformI18nBlock`
    const { client, loadClient } = await start({
      transformI18nBlock: source => {
        const code = String(source)
        return code.includes('import') ? code : `${IMPORT_SHARED}\n${code}`
      }
    })
    const registered = /SetImports\("[^"]+", \["[^"]*\/src\/locales\/shared\.json5"\]\)/
    expect(client.locales['import.ts']).toMatch(registered)
    for (const name of ['Block', 'NoImport']) {
      const url = `/src/${name}.vue?vue&type=i18n&index=0&lang.ts`
      expect(await loadClient(url)).toMatch(registered)
    }
    // a file that no longer imports another one has to say so
    expect(client.locales['en.ts']).toMatch(/SetImports\("[^"]+", \[\]\)/)
    // only a message that looks like an import
    expect(client.locales['import-text.yaml']).not.toContain('SetImports')
  })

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
