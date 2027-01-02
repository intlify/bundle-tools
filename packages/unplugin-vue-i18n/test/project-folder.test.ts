import fs from 'node:fs'
import os from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler, isTestFramework } from './utils'

const COMPILED = { hello: { type: 0 } }

const cwd = process.cwd()
const temp = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-folder-')))
const root = join(temp, '[old] app (1)')
fs.mkdirSync(join(root, 'src/locales'), { recursive: true })
fs.writeFileSync(join(root, 'src/locales/en.json'), '{ "hello": "hello {name}" }')
fs.writeFileSync(join(root, 'src/locales/fr.yaml'), "hello: 'bonjour {name}'\n")
fs.writeFileSync(join(root, 'src/locales/it.json5'), "{ hello: 'ciao {name}' }")
fs.mkdirSync(join(root, 'src/(shop)+[id]'))
fs.writeFileSync(join(root, 'src/(shop)+[id]/de.yaml'), "hello: 'hallo {name}'\n")
fs.mkdirSync(join(root, 'node_modules/dep'), { recursive: true })
fs.writeFileSync(join(root, 'node_modules/dep/en.json'), '{ "bye": "bye {name}" }')
process.chdir(root)

afterAll(() => {
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
})

const bundleMessages = (options: Record<string, unknown>) =>
  bundleAndRun('@intlify/unplugin-vue-i18n/messages', getCurrentTestBundler(), {
    input: './fixtures/bundle-messages.ts',
    ...options
  })

// Patterns that `path.resolve()` makes, as in the README, have the name of the folder in them. Its characters are not
// part of the pattern: `(1)` would be a group, so that `app (1)` matches a folder `app 1`
describe('a project in a folder with special characters in its name', () => {
  test.each(['src/locales/**', '**/*.{json,yaml,json5}'])(
    'has the messages of `include`: %s',
    async pattern => {
      for (const include of [[resolve(root, pattern)], [pattern]]) {
        const { module } = await bundleMessages({ include })
        expect(module).toMatchObject({ en: COMPILED, fr: COMPILED, it: COMPILED })
      }
    }
  )

  test('leaves out the files of `exclude`', async () => {
    const include = [resolve(root, 'src/locales/**')]
    const exclude = [resolve(root, 'src/locales/fr.*')]
    const { module } = await bundleMessages({ include, exclude })
    expect(Object.keys(module)).toEqual(['en', 'it'])
  })

  test('can have groups in its patterns', async () => {
    const { module } = await bundleMessages({ include: [resolve(root, 'src/locales/(en|fr).*')] })
    expect(Object.keys(module)).toEqual(['en', 'fr'])
  })

  test('compiles a locale file that is imported directly', async () => {
    const { module } = await bundleAndRun('fr.yaml', getCurrentTestBundler(), {
      target: join(root, 'src/locales'),
      include: [resolve(root, 'src/locales/**')]
    })
    expect(module).toMatchObject(COMPILED)
  })

  // Nuxt i18n passes the paths of the files. They are not patterns, also if they have special characters
  test.each(['src/locales/fr.yaml', 'src/(shop)+[id]/de.yaml'])(
    'finds a file by its path: %s',
    async file => {
      const include = [resolve(root, file)]
      const messages = await bundleMessages({ include })
      expect(Object.values(messages.module)).toMatchObject([COMPILED])
      const imported = await bundleAndRun(file, getCurrentTestBundler(), { target: root, include })
      expect(imported.module).toMatchObject(COMPILED)

      const others = await bundleMessages({ include: [resolve(root, 'src/**')], exclude: include })
      expect(Object.keys(others.module)).toHaveLength(3)
    }
  )

  test('leaves a file outside the folder to the bundler', async () => {
    const { module } = await bundleAndRun('ja.json', getCurrentTestBundler(), {
      target: './fixtures/locales/',
      include: [resolve(root, '**/*.json')]
    })
    expect(module.message).toBe(`@.caml:{'no apples'} | {0} apple | {n} apples`)
  })

  // If new files can also be in folders that are not watched, they are searched again in each build
  test.skipIf(isTestFramework('vite')).each([
    { pattern: 'src/*/en.json', folders: ['src'], cacheable: true },
    { pattern: 'src/later/*.json', folders: ['src/later'], cacheable: true },
    { pattern: '*/locales/*.yml', folders: ['src/locales'], cacheable: false },
    { pattern: '**/en.json', folders: ['src/locales'], cacheable: false }
  ])('watches $folders for $pattern', async ({ pattern, folders, cacheable }) => {
    for (const include of [[resolve(root, pattern)], [pattern]]) {
      const { stats } = await getCurrentTestBundler()('@intlify/unplugin-vue-i18n/messages', {
        input: './fixtures/bundle-messages.ts',
        include
      })
      const { contextDependencies } = stats!.compilation
      const dir = root.replaceAll('\\', '/')
      const watched = [...contextDependencies].filter(path => path.startsWith(dir))
      expect(watched).toEqual(folders.map(name => `${dir}/${name}`))
      const { modules } = stats!.toJson({ all: false, modules: true })
      expect(modules!.every(module => module.cacheable !== false)).toBe(cacheable)
    }
  })
})
