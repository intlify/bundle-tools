import fs from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler } from './utils'

const COMPILED = { hello: { type: 0 } }

function write(path: string, content: string) {
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, content, 'utf8')
}

// Bundlers resolve symbolic links, so the id of a linked file is its real path, which `include` does not
// match. The files must be compiled nevertheless (#779)
describe('resources behind a symbolic link', () => {
  let root: string
  let include: string[]

  beforeAll(() => {
    root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-link-')))
    const locales = join(root, 'packages/locales')
    write(join(locales, 'en.json'), '{ "hello": "hello {name}" }')
    write(join(locales, 'ja.json5'), "{\n  // comment\n  hello: 'こんにちは {name}',\n}")
    write(join(locales, 'fr.yaml'), "hello: 'bonjour {name}'\nbye: bye\n")
    write(join(locales, 'de.js'), "export default { hello: 'hallo {name}' }\n")
    // a workspace package, as package managers link it. `junction` needs no privileges on Windows
    fs.mkdirSync(join(root, 'node_modules/@my'), { recursive: true })
    fs.symlinkSync(locales, join(root, 'node_modules/@my/locales'), 'junction')
    include = [join(root, 'node_modules/@my/locales/**')]
  })

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  const bundleMessages = async (options: Record<string, unknown>) => {
    const { module } = await bundleAndRun(
      '@intlify/unplugin-vue-i18n/messages',
      getCurrentTestBundler(),
      { input: './fixtures/bundle-messages.ts', ...options }
    )
    return module
  }

  test('are compiled in the messages bundle', async () => {
    expect(await bundleMessages({ include })).toMatchObject({
      en: COMPILED,
      ja: COMPILED,
      fr: COMPILED,
      de: COMPILED
    })
  })

  test.each(['en.json', 'ja.json5', 'fr.yaml', 'de.js'])(
    'are compiled when they are imported directly: %s',
    async file => {
      const target = join(root, 'node_modules/@my/locales')
      const { module } = await bundleAndRun(file, getCurrentTestBundler(), { target, include })
      expect(module).toMatchObject(COMPILED)
    }
  )

  test('are left out by `exclude`, which matches the path of the link', async () => {
    const exclude = [join(root, 'node_modules/@my/locales/{ja,fr}.*')]
    const messages = await bundleMessages({ include, exclude })
    expect(Object.keys(messages).sort()).toEqual(['de', 'en'])
  })

  // a link to a file needs privileges on Windows
  test.skipIf(process.platform === 'win32')('have the locale of the link', async () => {
    const locales = join(root, 'src/locales')
    fs.mkdirSync(locales, { recursive: true })
    fs.symlinkSync(join(root, 'packages/locales/en.json'), join(locales, 'en-US.json'))
    const messages = await bundleMessages({ include: [join(locales, '**')] })
    expect(Object.keys(messages)).toEqual(['en-US'])
    expect(messages).toMatchObject({ 'en-US': COMPILED })
  })
})
