import fs from 'node:fs'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { escapePath } from 'tinyglobby'
import { afterAll, afterEach, describe, expect, test, vi } from 'vitest'
import { bundleAndRun, bundleVite } from '../utils'

const COMPILED = { hello: { type: 0 } }

const cwd = process.cwd()
const temp = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-folder-')))
const root = join(temp, '[old] {x} app (1)')
const files = {
  'src/locales/en.json': '{ "hello": "hello {name}", "bye": "bye", "unused": "unused" }',
  'src/locales/fr.yaml': "hello: 'bonjour {name}'\n",
  'src/locales/it.json5': "{ hello: 'ciao {name}' }",
  'src/(shop)+[id]/de.yaml': "hello: 'hallo {name}'\n",
  'src/pages/[id].js': "t('hello')\n",
  'src/pages/i.js': "t('bye')\n",
  '!main.js': "t('bye')\n"
}
for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(join(root, dirname(file)), { recursive: true })
  fs.writeFileSync(join(root, file), content)
}
process.chdir(root)

afterEach(() => {
  vi.unstubAllEnvs()
})

afterAll(() => {
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
})

const bundleMessages = async (options: Record<string, unknown>) => {
  const input = './fixtures/bundle-messages.ts'
  const id = '@intlify/unplugin-vue-i18n/messages'
  return (await bundleAndRun(id, bundleVite, { input, ...options })).module
}

// Patterns that `path.resolve()` makes, as in the README, have the name of the folder in them. Its characters are not
// part of the pattern: `(1)` would be a group, so that `app (1)` matches a folder `app 1`
describe('a project in a folder with special characters in its name', () => {
  test.each(['src/locales/**', '**/*.{json,yaml,json5}'])(
    'has the messages of `include`: %s',
    async pattern => {
      for (const include of [[resolve(root, pattern)], [pattern]]) {
        const messages = await bundleMessages({ include })
        expect(messages).toMatchObject({ en: COMPILED, fr: COMPILED, it: COMPILED })
      }
    }
  )

  test('leaves out the files of `exclude`', async () => {
    const include = [resolve(root, 'src/locales/**')]
    const exclude = [resolve(root, 'src/locales/fr.*')]
    expect(Object.keys(await bundleMessages({ include, exclude }))).toEqual(['en', 'it'])
  })

  test('can have groups in its patterns', async () => {
    const include = [resolve(root, 'src/locales/(en|fr).*')]
    expect(Object.keys(await bundleMessages({ include }))).toEqual(['en', 'fr'])
  })

  test('compiles a locale file that is imported directly', async () => {
    const { module } = await bundleAndRun('fr.yaml', bundleVite, {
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
      expect(Object.values(await bundleMessages({ include }))).toMatchObject([COMPILED])
      const { module } = await bundleAndRun(file, bundleVite, { target: root, include })
      expect(module).toMatchObject(COMPILED)

      const all = [resolve(root, 'src/*/*.{json,yaml,json5}')]
      const others = await bundleMessages({ include: all, exclude: include })
      expect(Object.keys(others)).toHaveLength(3)
    }
  )

  // Without the sources, all messages would be removed. Here, `\` is an escape
  const pages = resolve(root, 'src/pages/*.js')
  const dir = root.replaceAll('\\', '/')
  const escapedPages = `${escapePath(dir)}/src/pages/*.js`
  const idPage = 'src/pages/\\[id\\].js'
  test.each([
    { name: 'default', scanPatterns: undefined, keys: ['hello', 'bye'] },
    { name: 'absolute', scanPatterns: [pages], keys: ['hello', 'bye'] },
    { name: 'absolute, escaped folder', scanPatterns: [escapedPages], keys: ['hello', 'bye'] },
    { name: 'escaped', scanPatterns: [idPage], keys: ['hello'] },
    { name: 'a name with !', scanPatterns: [resolve(root, '!main.js')], keys: ['bye'] },
    { name: 'excluded', scanPatterns: [pages, `!${idPage}`], keys: ['bye'] },
    { name: 'excluded absolute', scanPatterns: [pages, `!${dir}/${idPage}`], keys: ['bye'] }
  ])('keeps the messages that its sources use: $name', async ({ scanPatterns, keys }) => {
    // messages are removed only in production
    vi.stubEnv('NODE_ENV', 'production')
    const messages = await bundleMessages({
      include: ['src/locales/en.json'],
      treeShaking: { scanPatterns }
    })
    expect(Object.keys(messages.en)).toEqual(keys)
  })
})
