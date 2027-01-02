import fs from 'node:fs'
import os from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { bundleAndRun, bundleVite } from '../utils'

const COMPILED = { hello: { type: 0 } }

const cwd = process.cwd()
const temp = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-folder-')))
const root = join(temp, '[old] app (1)')
const files = {
  'src/locales/en.json': '{ "hello": "hello {name}", "unused": "unused" }',
  'src/locales/fr.yaml': "hello: 'bonjour {name}'\n",
  'src/locales/it.json5': "{ hello: 'ciao {name}' }",
  'src/(shop)/de.yaml': "hello: 'hallo {name}'\n",
  'src/pages/[id].js': "t('hello')\n"
}
for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(join(root, dirname(file)), { recursive: true })
  fs.writeFileSync(join(root, file), content)
}
process.chdir(root)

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

  // Nuxt i18n passes the paths of the files. They are not patterns, also if they have special characters
  test.each([
    { file: 'src/locales/fr.yaml', include: 'src/locales/**' },
    { file: 'src/locales/fr.yaml', include: 'src/locales/fr.yaml' },
    { file: 'src/(shop)/de.yaml', include: 'src/(shop)/de.yaml' }
  ])('compiles $file that is imported directly: $include', async ({ file, include }) => {
    const { module } = await bundleAndRun(file, bundleVite, {
      target: root,
      include: [resolve(root, include)]
    })
    expect(module).toMatchObject(COMPILED)
  })

  // without the sources, all messages would be removed
  test.each([
    { patterns: 'default', treeShaking: true },
    { patterns: 'absolute', treeShaking: { scanPatterns: [resolve(root, 'src/**/*.js')] } },
    { patterns: 'escaped', treeShaking: { scanPatterns: ['src/pages/\\[id\\].js'] } }
  ])('keeps the messages that its sources use: $patterns patterns', async ({ treeShaking }) => {
    const messages = await bundleMessages({ include: ['src/locales/en.json'], treeShaking })
    expect(Object.keys(messages.en)).toEqual(['hello'])
  })
})
