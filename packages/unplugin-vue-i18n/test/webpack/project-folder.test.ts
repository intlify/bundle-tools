import fs from 'node:fs'
import os from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { bundleAndRun, bundleWebpack } from '../utils'

const COMPILED = { hello: { type: 0 } }

const cwd = process.cwd()
const temp = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-folder-')))
const root = join(temp, '[old] app (1)')
fs.mkdirSync(join(root, 'src/locales'), { recursive: true })
fs.writeFileSync(join(root, 'src/locales/en.json'), '{ "hello": "hello {name}", "unused": "" }')
fs.writeFileSync(join(root, 'src/locales/fr.yaml'), "hello: 'bonjour {name}'\n")
fs.writeFileSync(join(root, 'src/main.js'), "t('hello')\n")
process.chdir(root)

afterAll(() => {
  process.chdir(cwd)
  fs.rmSync(temp, { recursive: true, force: true })
})

// see also the tests on Vite
describe('a project in a folder with special characters in its name', () => {
  const include = [resolve(root, 'src/locales/**')]

  test('has the messages of `include`, and keeps those that its sources use', async () => {
    const { module } = await bundleAndRun('@intlify/unplugin-vue-i18n/messages', bundleWebpack, {
      input: './fixtures/bundle-messages.ts',
      include,
      treeShaking: true
    })
    expect(module).toMatchObject({ en: COMPILED, fr: COMPILED })
    expect(Object.keys(module.en)).toEqual(['hello'])
  })

  test.each(['en.json', 'fr.yaml'])('compiles %s that is imported directly', async file => {
    const { module } = await bundleAndRun(file, bundleWebpack, {
      target: join(root, 'src/locales'),
      include
    })
    expect(module).toMatchObject(COMPILED)
  })
})
