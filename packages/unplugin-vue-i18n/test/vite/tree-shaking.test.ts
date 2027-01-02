import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { compileFunction } from 'node:vm'
import {
  build as build6,
  createBuilder as createBuilder6,
  createServer as createServer6
} from 'rollup-vite'
import {
  build as build8,
  createBuilder as createBuilder8,
  createServer as createServer8
} from 'vite'
import {
  build as build7,
  createBuilder as createBuilder7,
  createServer as createServer7
} from 'vite7'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import vueI18n from '../../src/vite'
import { bundleAndRun, bundleVite } from '../utils'

const CREATE_SERVERS = {
  vite6: createServer6,
  vite7: createServer7,
  vite8: createServer8
} as unknown as Record<string, typeof createServer8>

const BUILDS = {
  vite6: build6,
  vite7: build7,
  vite8: build8
} as unknown as Record<string, typeof build8>

const CREATE_BUILDERS = {
  vite6: createBuilder6,
  vite7: createBuilder7,
  vite8: createBuilder8
} as unknown as Record<string, typeof createBuilder8>

async function waitFor(check: () => boolean, timeout: number): Promise<boolean> {
  const end = Date.now() + timeout
  while (!check()) {
    if (Date.now() > end) return false
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return true
}

// Vite builds for production only when NODE_ENV is `production`, and vitest sets it to `test`
beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'production')
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('tree-shaking: standalone locale files', () => {
  const localeInclude = [resolve(__dirname, '../fixtures/locales/treeshaking-en.json')]

  test('removes unused keys from global locale file', async () => {
    // treeshaking.vue uses $t('hello') only
    // treeshaking-en.json has { hello, unused, other, nav.home, nav.about, nav.contact }
    const { code } = await bundleVite('treeshaking-en.json', {
      target: './fixtures/locales/',
      include: localeInclude,
      treeShaking: {
        // Scan the Vue file that only uses $t('hello')
        scanPatterns: [resolve(__dirname, '../fixtures/treeshaking.vue')]
      }
    })
    // 'hello' key should be in the output
    expect(code).toContain('hello!')
    // 'unused' and 'other' keys should be removed
    expect(code).not.toContain('this should be removed')
    expect(code).not.toContain('other message')
    // nested nav keys should be removed
    expect(code).not.toContain('About')
    expect(code).not.toContain('Contact')
  })

  test('keeps all keys when treeShaking is disabled', async () => {
    const { code } = await bundleVite('treeshaking-en.json', {
      target: './fixtures/locales/',
      include: localeInclude
      // treeShaking not set
    })
    // All keys should be present
    expect(code).toContain('hello!')
    expect(code).toContain('this should be removed')
    expect(code).toContain('other message')
    expect(code).toContain('Home')
    expect(code).toContain('About')
  })

  test('keep-all strategy preserves all keys when dynamic key detected', async () => {
    const { code } = await bundleVite('treeshaking-en.json', {
      target: './fixtures/locales/',
      include: localeInclude,
      treeShaking: {
        dynamicKeyStrategy: 'keep-all',
        // Scan file with dynamic key usage: $t(dynamicKey)
        scanPatterns: [resolve(__dirname, '../fixtures/treeshaking-dynamic.vue')]
      }
    })
    // Dynamic key detected → all keys preserved
    expect(code).toContain('hello!')
    expect(code).toContain('this should be removed')
    expect(code).toContain('other message')
  })

  test('ignore strategy removes unused keys despite dynamic keys', async () => {
    const { code } = await bundleVite('treeshaking-en.json', {
      target: './fixtures/locales/',
      include: localeInclude,
      treeShaking: {
        dynamicKeyStrategy: 'ignore',
        scanPatterns: [resolve(__dirname, '../fixtures/treeshaking-dynamic.vue')]
      }
    })
    // Static key 'hello' should remain
    expect(code).toContain('hello!')
    // Unused keys should be removed despite dynamic usage
    expect(code).not.toContain('this should be removed')
    expect(code).not.toContain('other message')
  })

  test('safelist preserves matching keys', async () => {
    const { code } = await bundleVite('treeshaking-en.json', {
      target: './fixtures/locales/',
      include: localeInclude,
      treeShaking: {
        safelist: ['other', 'nav.*'],
        scanPatterns: [resolve(__dirname, '../fixtures/treeshaking.vue')]
      }
    })
    // 'hello' is used in template
    expect(code).toContain('hello!')
    // 'other' is in safelist
    expect(code).toContain('other message')
    // 'nav.*' matches nav.home, nav.about, nav.contact
    expect(code).toContain('Home')
    expect(code).toContain('About')
    expect(code).toContain('Contact')
    // 'unused' is not in safelist and not used
    expect(code).not.toContain('this should be removed')
  })
})

describe('tree-shaking: keys that are not known', () => {
  let root: string

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-shaking-')))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(root, { recursive: true, force: true })
  })

  const bundle = async (template: string, treeShaking: Record<string, unknown> = {}) => {
    const messages = { hello: '', menu: { home: '' }, status: { on: '', off: '' }, unused: '' }
    fs.writeFileSync(join(root, 'en.json'), JSON.stringify(messages))
    fs.writeFileSync(
      join(root, 'App.vue'),
      `<script setup>\nconst items = [{ label: 'menu.home' }]\n</script>\n<template>${template}</template>\n`
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { module } = await bundleAndRun('en.json', bundleVite, {
      target: root,
      include: [join(root, 'en.json')],
      treeShaking: { scanPatterns: [join(root, '*.vue')], ...treeShaking }
    })
    return { keys: Object.keys(module), warnings: warn.mock.calls.flat().join(' ') }
  }

  test('keep all messages by default, and the warning has the file', async () => {
    const { keys, warnings } = await bundle('{{ $t(`status.${status}`) }}')
    expect(keys).toEqual(['hello', 'menu', 'status', 'unused'])
    expect(warnings).toContain(`dynamic key usage detected in 1 file(s), such as ${root}/App.vue.`)
  })

  test('keep only what the sources have a string for with `ignore`', async () => {
    const template = `{{ $t('hello') }} {{ $t(items[0].label) }} {{ $t(\`status.\${status}\`) }}`
    const { keys } = await bundle(template, { dynamicKeyStrategy: 'ignore' })
    expect(keys).toEqual(['hello', 'menu', 'status'])
  })

  test('are not in calls of other functions', async () => {
    const { keys, warnings } = await bundle(
      `<p @click="submit(form)">{{ $t('hello') }} {{ $d(date) }} {{ count(items) }}</p>`
    )
    expect(keys).toEqual(['hello', 'menu'])
    expect(warnings).not.toContain('dynamic key usage')
  })
})

describe('tree-shaking: links between messages', () => {
  const locales = resolve(__dirname, '../fixtures/locales-linked')
  const bundle = (file: string) =>
    bundleAndRun(file, bundleVite, {
      target: `${locales}/`,
      include: [`${locales}/*.{json,yaml}`],
      defaultSFCLang: 'yaml',
      treeShaking: { scanPatterns: [join(locales, 'page.{js,vue}')] }
    })

  // `page.js` only uses `greeting`, which has a link to `menu.home`, and this one to `names.site` in the other file. The
  // `<i18n>` block of `page.vue` has a link to `license`
  test('keeps the messages that others link to, also in other files', async () => {
    expect(Object.keys((await bundle('en.json')).module)).toEqual(['greeting', 'menu'])
    expect(Object.keys((await bundle('names.yaml')).module)).toEqual(['names', 'license'])
  })
})

describe('tree-shaking: files with a part of the messages, or with all locales', () => {
  const cwd = process.cwd()
  let root: string

  function write(files: Record<string, string>) {
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(dirname(join(root, file)), { recursive: true })
      fs.writeFileSync(join(root, file), content)
    }
  }

  beforeEach(() => {
    const temp = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-shaking-')))
    // the folders above the project say nothing about its files
    root = join(temp, 'about')
    fs.mkdirSync(root)
    process.chdir(root)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    process.chdir(cwd)
    fs.rmSync(dirname(root), { recursive: true, force: true })
  })

  test('takes what is before the keys from the path of the file', async () => {
    write({
      'src/main.js': `export const use = ({ t, tm }) => [
  t('common.save'), t('home.title'), t(\`errors.http_\${code}\`), tm('menu'), t('about.title')
]
export const files = import.meta.glob('./**/*.{json,yaml}', { eager: true, import: 'default' })
`,
      'src/locales/en/common.json': '{ "save": "", "unused": "" }',
      'src/locales/en/menu.yaml': 'open: ""\nclose: ""\n',
      'src/locales/errors.json':
        '{ "en": { "http_404": "", "other": "" }, "ja": { "http_404": "" } }',
      'src/Home/en.json': '{ "title": "", "unused": "" }',
      // the app uses these as `about`
      'src/locales/en/texts.json': '{ "title": "", "unused": "" }'
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const result = await BUILDS[process.env.TEST_VITE_TYPE || 'vite8']({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [
        vue(),
        vueI18n({
          include: [join(root, 'src/**/*.{json,yaml}')],
          treeShaking: { dynamicKeyStrategy: 'ignore' }
        })
      ],
      build: { write: false, minify: false, lib: { entry: 'src/main.js', formats: ['cjs'] } }
    })
    const [{ code }] = (result as { output: { code: string }[] }[])[0].output
    const module = {} as { files: Record<string, Record<string, object>> }
    compileFunction(code, ['exports'])(module)

    const { 'src/locales/errors.json': { en, ja } = {}, ...others } = Object.fromEntries(
      Object.entries(module.files).map(([file, messages]) => [file.replace('./', 'src/'), messages])
    )
    expect([en, ja].map(messages => Object.keys(messages))).toEqual([['http_404'], ['http_404']])
    expect(
      Object.fromEntries(Object.entries(others).map(([file, all]) => [file, Object.keys(all)]))
    ).toEqual({
      'src/locales/en/common.json': ['save'],
      'src/locales/en/menu.yaml': ['open', 'close'],
      'src/Home/en.json': ['title'],
      'src/locales/en/texts.json': ['title', 'unused']
    })
    expect(warn.mock.calls.flat().join(' ')).toContain(
      `cannot tell which messages of 1 locale file(s) are used, such as ${root}/src/locales/en/texts.json.`
    )
  })

  test('warns if the environments are built at the same time', async () => {
    write({
      'src/main.js':
        "import messages from './texts.json'\nexport const use = t => [messages, t('common.save')]\n",
      'src/texts.json': '{ "title": "" }'
    })
    const wait = (time: number) => new Promise<void>(resolve => setTimeout(resolve, time))
    // the scan that starts first ends last, and both builds end after it
    const { readFile } = fs.promises
    let reads = 0
    vi.spyOn(fs.promises, 'readFile').mockImplementation(async (...args) => {
      if (reads++ === 0) await wait(200)
      return readFile(...args)
    })
    const slow = { name: 'slow', load: (id: string) => (/main/.test(id) ? wait(500) : undefined) }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const input = join(root, 'src/main.js')
    const builder = await CREATE_BUILDERS[process.env.TEST_VITE_TYPE || 'vite8']({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [slow, vue(), vueI18n({ include: [join(root, 'src/*.json')], treeShaking: true })],
      build: { write: false },
      builder: { sharedConfigBuild: true, sharedPlugins: true },
      environments: {
        client: { build: { rollupOptions: { input } } },
        ssr: { build: { ssr: true, rollupOptions: { input } } }
      }
    })
    await Promise.all(Object.values(builder.environments).map(item => builder.build(item)))
    expect(warn.mock.calls.flat().join(' ')).toContain('cannot tell which messages of 1 locale')
  })
})

describe('tree-shaking: development', () => {
  const file = resolve(__dirname, '../fixtures/locales/treeshaking-en.json')
  const options = {
    include: [file],
    treeShaking: { scanPatterns: [resolve(__dirname, '../fixtures/treeshaking.vue')] }
  }
  const all = ['hello', 'unused', 'other', 'nav']

  // the sources change while the server runs, so a key can be used later
  test.each(['development', 'production'])(
    'keeps all keys on the dev server with `NODE_ENV=%s`',
    async env => {
      vi.stubEnv('NODE_ENV', env)
      const createServer = CREATE_SERVERS[process.env.TEST_VITE_TYPE || 'vite8']
      const server = await createServer({
        configFile: false,
        logLevel: 'silent',
        appType: 'custom',
        optimizeDeps: { noDiscovery: true },
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        plugins: [vue(), vueI18n(options)]
      })
      try {
        const { default: bundle } = await server.ssrLoadModule(
          '@intlify/unplugin-vue-i18n/messages'
        )
        expect(Object.values(bundle).map(messages => Object.keys(messages as object))).toEqual([
          all
        ])
        const { default: messages } = await server.ssrLoadModule(file)
        expect(Object.keys(messages)).toEqual(all)
      } finally {
        await server.close()
      }
    }
  )

  test('keeps all keys in a build that is not for production', async () => {
    vi.stubEnv('NODE_ENV', 'development')
    const { module } = await bundleAndRun('treeshaking-en.json', bundleVite, {
      target: './fixtures/locales/',
      ...options
    })
    expect(Object.keys(module)).toEqual(all)
  })

  test('keeps all keys on a dev server that starts after a build with the same plugins', async () => {
    const type = process.env.TEST_VITE_TYPE || 'vite8'
    const plugins = [vue(), vueI18n(options)]
    const config = { configFile: false as const, logLevel: 'silent' as const, plugins }
    const lib = { entry: file, formats: ['es' as const], fileName: 'messages' }
    const result = await BUILDS[type]({ ...config, build: { write: false, minify: false, lib } })
    const [{ code }] = (result as { output: { code: string }[] }[])[0].output
    expect(code).not.toContain('this should be removed')

    const server = await CREATE_SERVERS[type]({
      ...config,
      appType: 'custom',
      optimizeDeps: { noDiscovery: true },
      server: { middlewareMode: true, hmr: false, ws: false, watch: null }
    })
    try {
      const { default: messages } = await server.ssrLoadModule(file)
      expect(Object.keys(messages)).toEqual(all)
    } finally {
      await server.close()
    }
  })
})

describe('tree-shaking: watch mode', () => {
  let root: string

  function write(file: string, content: string) {
    fs.mkdirSync(dirname(join(root, file)), { recursive: true })
    fs.writeFileSync(join(root, file), content)
  }

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-shaking-')))
    // the output of the library is `main.js`
    write('package.json', '{ "type": "module" }')
    write('src/locales/en.json', '{ "hello": "FILE-HELLO", "bye": "FILE-BYE" }')
    write(
      'src/App.vue',
      `<template><p>{{ $t('hello') }}</p></template>
<i18n global>
{ "en": { "hello": "BLOCK-HELLO", "bye": "BLOCK-BYE" } }
</i18n>
`
    )
    write('src/page.js', "export const page = t => t('hello')\n")
    write(
      'src/main.js',
      `export { default as file } from './locales/en.json'
export { default as App } from './App.vue'
export * from './page.js'
`
    )
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  // Rollup (Vite 6 and 7) takes the result of a module whose code has not changed from its cache, but the messages
  // of a locale file and of a block also depend on the sources
  test('has the messages in use after each rebuild', { timeout: 60_000 }, async () => {
    type Event = { code: string; result?: { close: () => unknown } }
    type Watcher = {
      on: (name: 'event', listener: (event: Event) => void) => void
      close: () => unknown
    }
    const type = process.env.TEST_VITE_TYPE || 'vite8'
    // Rollup asks the plugins in their order about a module in its cache, until one of them answers. This one comes
    // after the plugin, and before the one of Vue, which answers for all modules
    const asked: string[] = []
    const other = {
      name: 'other',
      shouldTransformCachedModule({ id }: { id: string }) {
        asked.push(id)
      }
    }
    const watcher = (await BUILDS[type]({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [
        other,
        vue(),
        vueI18n({ include: [join(root, 'src/locales/**')], treeShaking: true })
      ],
      build: {
        minify: false,
        lib: { entry: 'src/main.js', formats: ['es'], fileName: 'main' },
        rollupOptions: { external: ['vue'] },
        // with polling, as the tests of webpack in watch mode do. Rollup takes `chokidar`, and Rolldown `watcher`
        watch: {
          chokidar: { usePolling: true, interval: 50 },
          watcher: { usePolling: true, pollInterval: 50 }
        } as never
      }
    })) as unknown as Watcher
    let builds = 0
    watcher.on('event', event => {
      if (event.code === 'BUNDLE_END') event.result?.close()
      if (event.code === 'END') builds++
    })
    const output = () => fs.readFileSync(join(root, 'dist/main.js'), 'utf8')
    // waits for a build, and for those that follow it at once
    const built = async (count: number) => {
      if (!(await waitFor(() => builds >= count, 30_000))) return false
      for (let last = -1; last !== builds; ) {
        last = builds
        await new Promise(resolve => setTimeout(resolve, 500))
      }
      return true
    }
    const edit = async (content: string) => {
      // the watcher can miss an edit that comes right after the build, so write the file until it notices
      const before = builds
      for (let i = 0; i < 20 && builds === before; i++) {
        write('src/page.js', content)
        await waitFor(() => builds > before, 1000)
      }
      return built(before + 1)
    }
    try {
      expect(await built(1)).toBe(true)
      expect(output()).toContain('FILE-HELLO')
      expect(output()).toContain('BLOCK-HELLO')
      expect(output()).not.toContain('BYE')
      expect(await edit("export const page = t => t('hello') + t('bye')\n")).toBe(true)
      expect(output()).toContain('FILE-BYE')
      expect(output()).toContain('BLOCK-BYE')
      // the keys of an earlier build are not in use any more
      expect(await edit("export const page = t => t('hello')\n")).toBe(true)
      expect(output()).not.toContain('BYE')
      // The plugin only answers for its own modules. Rolldown (Vite 8) has no such cache, and asks no plugin
      const isAsked = (file: string) => asked.some(id => id.endsWith(file))
      expect([isAsked('src/main.js'), isAsked('en.json')]).toEqual([type !== 'vite8', false])
    } finally {
      await watcher.close()
    }
  })
})

describe('tree-shaking: SFC custom blocks', () => {
  test('filters unused keys from <i18n global> block', async () => {
    // Scan treeshaking.vue which uses $t('hello') to determine used keys
    const { module } = await bundleAndRun('treeshaking-global.vue', bundleVite, {
      treeShaking: {
        scanPatterns: [resolve(__dirname, '../fixtures/treeshaking.vue')],
        // not the message `other` of the block
        safelist: ['page.other']
      }
    })
    // global blocks use __i18nGlobal, not __i18n
    expect(module.__i18nGlobal).toBeDefined()
    const i18n = module.__i18nGlobal.pop()
    expect(i18n.resource.en.hello).toBeDefined()
    expect(i18n.resource.en.unused).toBeUndefined()
    expect(i18n.resource.en.other).toBeUndefined()
  })

  test('preserves all keys in component-scoped <i18n> block', async () => {
    const { module } = await bundleAndRun('treeshaking-local.vue', bundleVite, {
      treeShaking: {
        scanPatterns: [resolve(__dirname, '../fixtures/treeshaking-local.vue')]
      }
    })
    const i18n = module.__i18n.pop()
    // Component scope: all keys should be preserved regardless of usage
    expect(i18n.resource.en.hello).toBeDefined()
    expect(i18n.resource.en.notUsedInTemplate).toBeDefined()
  })
})
