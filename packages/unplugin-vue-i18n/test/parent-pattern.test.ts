import fs from 'node:fs'
import os from 'node:os'
import { dirname, join, parse, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler, isTestFramework } from './utils'

const cwd = process.cwd()
const temp = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-parent-')))

afterAll(() => {
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
})

const input = './fixtures/bundle-messages.ts'

async function getLocales(options: Record<string, unknown>) {
  const bundler = getCurrentTestBundler()
  const id = '@intlify/unplugin-vue-i18n/messages'
  const { module } = await bundleAndRun(id, bundler, { input, ...options })
  return Object.keys(module).sort()
}

// In a monorepo, a pattern can go up from the current folder and come back into it through a wildcard (#858)
describe.each(['app', 'app (1)'])('patterns above the current folder `%s`', name => {
  const packages = join(temp, `monorepo of ${name}`, 'packages')
  const root = join(packages, name)
  // as they are, and as `path.resolve()` makes them
  const forms = (pattern: string) => [[pattern], [resolve(root, pattern)]]

  beforeAll(() => {
    for (const file of [
      `${name}/src/locales/en.json`,
      `${name}/src/locales/fr.json`,
      `${name}/src/later/README.md`,
      `${name}/node_modules/dep/src/later/README.md`,
      'ui/src/locales/de.json',
      'ui/src/locales/ja.json',
      'ui/src/later/README.md'
    ]) {
      fs.mkdirSync(dirname(join(packages, file)), { recursive: true })
      fs.writeFileSync(join(packages, file), '{ "hello": "hello" }')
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

  test.skipIf(isTestFramework('vite'))('watches the folders that can get files', async () => {
    for (const include of forms('../**/later/*.json')) {
      const { stats } = await getCurrentTestBundler()('@intlify/unplugin-vue-i18n/messages', {
        input,
        include
      })
      const dir = packages.replaceAll('\\', '/')
      const watched = [...stats!.compilation.contextDependencies]
        .filter(path => path.startsWith(dir))
        .sort()
      expect(watched).toEqual([`${dir}/${name}/src/later`, `${dir}/ui/src/later`])
    }
  })
})
