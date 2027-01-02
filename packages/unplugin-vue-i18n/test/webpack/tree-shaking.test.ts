import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import webpack from 'webpack'
import vueI18n from '../../src/webpack'

const require = createRequire(import.meta.url)

const cwd = process.cwd()
let temp: string
let root: string

function write(file: string, content: string) {
  fs.mkdirSync(dirname(join(root, file)), { recursive: true })
  fs.writeFileSync(join(root, file), content)
}

beforeEach(() => {
  temp = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-shaking-')))
  root = join(temp, '[old] app (1)')
  write('src/locales/en.json', '{ "hello": "hello", "bye": "bye", "unused": "unused" }')
  write('src/locales/ja.js', "export default { hello: 'こんにちは' }\n")
  write(
    'src/main.js',
    `export { default as bundle } from '@intlify/unplugin-vue-i18n/messages'
export { default as file } from './locales/en.json'
export { default as script } from './locales/ja.js'
export * from './page.js'
`
  )
  write('src/page.js', "export const page = t => t('hello')\n")
  process.chdir(root)
})

afterEach(() => {
  vi.restoreAllMocks()
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
})

// the keys of the `messages` bundle, and of a locale file that is imported directly. `cached` has the names of the locale
// files that webpack can take from its cache
async function build(config: webpack.Configuration = {}) {
  const output = join(root, 'dist/main.cjs')
  const compiler = webpack({
    mode: 'production',
    context: root,
    entry: './src/main.js',
    output: { path: dirname(output), filename: 'main.cjs', library: { type: 'commonjs2' } },
    plugins: [vueI18n({ include: [resolve(root, 'src/locales/**')], treeShaking: true }) as never],
    ...config
  })!
  const cached = await new Promise<string[]>((resolve, reject) => {
    compiler.run((err, stats) => {
      if (err || stats?.hasErrors()) return reject(err ?? new Error(stats!.toString()))
      // the modules that webpack has joined are in another module
      const names = [...stats!.compilation.modules]
        .flatMap(module => ('modules' in module ? (module.modules as webpack.Module[]) : module))
        .filter(
          module => module.buildInfo?.cacheable && module.nameForCondition()?.includes('locales')
        )
        .map(module => basename(module.nameForCondition()!))
      compiler.close(err => (err ? reject(err) : resolve([...new Set(names)].sort())))
    })
  })
  delete require.cache[output]
  const { bundle, file } = require(output)
  return { bundle: Object.keys(bundle.en), file: Object.keys(file), cached }
}

describe('tree-shaking', () => {
  // webpack does not wait for `buildStart()`: it loads the locale files while the sources are scanned
  test('waits for the scan of the sources', async () => {
    const { readFile } = fs.promises
    vi.spyOn(fs.promises, 'readFile').mockImplementation(async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 300))
      return readFile(...args)
    })
    expect(await build()).toMatchObject({ bundle: ['hello'], file: ['hello'] })
  })

  test('has the messages for new uses in spite of the persistent cache', async () => {
    const cache = { type: 'filesystem', cacheDirectory: join(root, '.cache') } as const
    expect(await build({ cache })).toMatchObject({ bundle: ['hello'], file: ['hello'] })
    write('src/page.js', "export const page = t => t('hello') + t('bye')\n")
    expect(await build({ cache })).toMatchObject({
      bundle: ['hello', 'bye'],
      file: ['hello', 'bye']
    })
  })

  // JS and TS files keep all their messages, so they do not depend on the sources
  test('leaves only the files that can have messages removed out of the cache', async () => {
    expect((await build()).cached).toEqual(['ja.js'])
  })

  // the messages of the bundle and of a block have their whole keys
  test('takes what is before the keys from the path of an imported file', async () => {
    write('src/locales/en/common.json', '{ "bye": "bye", "unused": "unused" }')
    write(
      'src/main.js',
      fs.readFileSync(join(root, 'src/main.js'), 'utf8').replace('en.json', 'en/common.json')
    )
    write('src/page.js', "export const page = t => t('hello') + t('common.bye')\n")
    expect(await build()).toMatchObject({ bundle: ['hello'], file: ['bye'] })
  })

  const all = ['hello', 'bye', 'unused']

  test('keeps all messages in development', async () => {
    expect(await build({ mode: 'development' })).toEqual({
      bundle: all,
      file: all,
      cached: ['en.json', 'ja.js']
    })
  })

  // Otherwise all messages would be removed. The default pattern is `src/**` in the `context`
  test('keeps all messages and warns if it finds no source files', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const config = { context: join(root, 'src'), entry: './main.js' }
    expect(await build(config)).toMatchObject({ bundle: all, file: all })
    expect(warn.mock.calls.flat().join(' ')).toContain('no source files found')
  })

  test('keeps all messages and warns if it cannot read a source file', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { readFile } = fs.promises
    vi.spyOn(fs.promises, 'readFile').mockImplementation(async (...args) => {
      if (typeof args[0] === 'string' && args[0].endsWith('page.js')) throw new Error('EACCES')
      return readFile(...args)
    })
    expect(await build()).toMatchObject({ bundle: all, file: all })
    expect(warn.mock.calls.flat().join(' ')).toContain('failed to analyze 1 file')
  })
})
