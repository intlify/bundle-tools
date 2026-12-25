import fs from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler } from './utils'

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

async function bundleMessages(files: Record<string, string>) {
  const root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-other-')))
  cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, 'locales', name)
    fs.mkdirSync(dirname(path), { recursive: true })
    fs.writeFileSync(path, content, 'utf8')
  }
  const { module } = await bundleAndRun(
    '@intlify/unplugin-vue-i18n/messages',
    getCurrentTestBundler(),
    { input: './fixtures/bundle-messages.ts', include: [join(root, 'locales/**')] }
  )
  return Object.keys(module).sort()
}

const JS = "export default { hello: 'hello' }\n"

// A pattern such as `locales/**` also matches the other files in the folder. They have no messages (#803)
test.each([
  ['README.md', '# Translations\n'],
  ['types.d.ts', 'export interface Messages {\n  hello: string\n}\n'],
  ['types.d.mts', 'export interface Messages {\n  hello: string\n}\n'],
  ['notes.txt', 'Ask before you change the messages\n'],
  ['flags/en.svg', '<svg xmlns="http://www.w3.org/2000/svg" />\n'],
  // a backup and an unsaved file of editors
  ['en.json~', '{ "hello": "hello" }\n'],
  ['#en.json#', '{ "hello": "hel']
])('the messages bundle ignores %s', async (name, content) => {
  expect(await bundleMessages({ 'en.json': '{ "hello": "hello" }', [name]: content })).toEqual([
    'en'
  ])
})

// without `.ts`, as the `ts-loader` of the tests does not allow files outside the package
test('the messages bundle has the locale files of all formats', async () => {
  const locales = await bundleMessages({
    'a.json': '{ "hello": "hello" }',
    'b.json5': "{ hello: 'hello' }",
    'c.yaml': 'hello: hello',
    'd.yml': 'hello: hello',
    'e.js': JS,
    'f.mjs': JS,
    'g.mts': JS
  })
  expect(locales).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g'])
})
