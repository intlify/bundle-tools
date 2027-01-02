import fs from 'node:fs'
import os from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { bundleAndRun, bundleVite } from '../utils'

const cwd = process.cwd()
const temp = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-parent-')))

afterEach(() => {
  vi.unstubAllEnvs()
})

afterAll(() => {
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
})

const input = './fixtures/bundle-messages.ts'

async function getMessages(options: Record<string, unknown>) {
  const id = '@intlify/unplugin-vue-i18n/messages'
  return (await bundleAndRun(id, bundleVite, { input, ...options })).module
}

const getLocales = async (options: Record<string, unknown>) =>
  Object.keys(await getMessages(options)).sort()

// In a monorepo, a pattern can go up from the current folder and come back into it through a wildcard (#858)
describe.each(['app', 'app (1)'])('patterns above the current folder `%s`', name => {
  const packages = join(temp, `monorepo of ${name}`, 'packages')
  const root = join(packages, name)
  // as they are, and as `path.resolve()` makes them
  const forms = (pattern: string) => [[pattern], [resolve(root, pattern)]]

  beforeAll(() => {
    const locale = '{ "hello": "hello" }'
    const files = {
      [`${name}/src/locales/en.json`]: locale,
      [`${name}/src/locales/fr.json`]: locale,
      'ui/src/locales/de.json': locale,
      'ui/src/locales/ja.json': locale,
      [`${name}/keys.json`]: '{ "app": "", "ui": "", "test": "", "dep": "", "type": "" }',
      [`${name}/src/page.js`]: "t('app')",
      [`${name}/src/page.spec.js`]: "t('test')",
      [`${name}/src/node_modules/dep/index.js`]: "t('dep')",
      [`${name}/src/keys.d.ts`]: "type Key = 'type'",
      'ui/src/page.js': "t('ui')",
      'ui/src/page.spec.js': "t('test')",
      'ui/src/node_modules/dep/index.js': "t('dep')",
      'ui/src/keys.d.ts': "type Key = 'type'"
    }
    for (const [file, content] of Object.entries(files)) {
      fs.mkdirSync(dirname(join(packages, file)), { recursive: true })
      fs.writeFileSync(join(packages, file), content)
    }
    process.chdir(root)
  })

  test.each([
    '../*/src/locales/*.json',
    '../**/src/locales/*.json',
    '../{app*,ui}/src/locales/*.json',
    '../../*/*/src/locales/*.json'
  ])('has the messages of `include`: %s', async pattern => {
    for (const include of forms(pattern)) {
      expect(await getLocales({ include })).toEqual(['de', 'en', 'fr', 'ja'])
    }
  })

  test.each([
    ['src/locales/*.json', '../*/src/locales/{fr,ja}.json', ['en']],
    ['src/locales/*.json', join(parse(temp).root, '**/locales/fr.json'), ['en']],
    ['../*/src/locales/*.json', '../*/src/locales/{fr,ja}.json', ['de', 'en']],
    ['../*/src/locales/*.json', 'src/locales/fr.json', ['de', 'en', 'ja']],
    ['../../*/*/src/locales/*.json', '../*/src/locales/{fr,ja}.json', ['de', 'en']]
  ])('has the messages of `include` %s without `exclude` %s', async (pattern, other, locales) => {
    for (const include of forms(pattern)) {
      for (const exclude of forms(other)) {
        expect(await getLocales({ include, exclude })).toEqual(locales)
      }
    }
  })

  test.each([
    { patterns: ['../*/src/**/*.{js,ts}'], keys: ['app', 'ui', 'test'] },
    { patterns: ['../**/src/**/*.{js,ts}'], keys: ['app', 'ui', 'test'] },
    { patterns: ['../*/src/**/*.js', '!../*/src/*.spec.js'], keys: ['app', 'ui'] },
    { patterns: ['src/**/*.js', '!../*/src/*.spec.js'], keys: ['app'] },
    // a group, and not an exclusion
    { patterns: ['!(ui)/**/*.js'], keys: ['app', 'test'] }
  ])('keeps the messages that the sources of $patterns use', async ({ patterns, keys }) => {
    // messages are removed only in production
    vi.stubEnv('NODE_ENV', 'production')
    const absolute = patterns.map(item => {
      const [, exclusion, path] = item.match(/^(!(?!\())?(.*)/)!
      return `${exclusion ?? ''}${resolve(root, path)}`
    })
    for (const scanPatterns of [patterns, absolute]) {
      const messages = await getMessages({ include: ['keys.json'], treeShaking: { scanPatterns } })
      expect(Object.keys(messages.keys)).toEqual(keys)
    }
  })
})
