import type { MessageCompilerContext } from '@intlify/core-base'

import { compile, createMessageContext } from '@intlify/core-base'
import fs from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler } from './utils'

// the merge of the locale files in the `messages` bundle (#785)
describe('the same key in several locale files', () => {
  let root: string

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-override-')))
  })

  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  /** Bundles an `en.json` for each of `files`, in this order, and returns the messages of `en` */
  async function bundle(...files: Record<string, unknown>[]) {
    const include = files.map((messages, i) => {
      fs.mkdirSync(join(root, `${i}`))
      fs.writeFileSync(join(root, `${i}/en.json`), JSON.stringify(messages))
      return join(root, `${i}/**`)
    })
    const { exports: messages } = await bundleAndRun(
      '@intlify/unplugin-vue-i18n/messages',
      getCurrentTestBundler(),
      { input: './fixtures/bundle-messages.ts', include }
    )
    return messages.en
  }

  function format(message: any): unknown {
    const context = createMessageContext({ named: { name: 'Vue' }, list: ['Vue'] })
    return compile(message, {} as MessageCompilerContext)(context)
  }

  test.each([
    ['Welcome', 'Hi, {name}', 'Hi, Vue'],
    ['Welcome', 'Hi, {0}', 'Hi, Vue'],
    ['Hi, {name}', 'Welcome', 'Welcome'],
    ['one | many', 'Hi, {name}', 'Hi, Vue']
  ])('the later message is used: %s, %s', async (earlier, later, expected) => {
    const messages = await bundle(
      { hello: earlier, nested: { hello: earlier, earlier } },
      { hello: later, nested: { hello: later, later } }
    )
    expect(format(messages.hello)).toBe(expected)
    expect(format(messages.nested.hello)).toBe(expected)
    expect(Object.keys(messages.nested).sort()).toEqual(['earlier', 'hello', 'later'])
  })

  test('a key can have a message and nested messages', async () => {
    const messages = await bundle(
      { menu: 'Menu' },
      { menu: { file: 'File' } },
      { menu: 'Menu of {name}' }
    )
    expect(format(messages.menu)).toBe('Menu of Vue')
    expect(format(messages.menu.file)).toBe('File')
  })

  test('nested messages replace an earlier array', async () => {
    const messages = await bundle({ items: ['a', 'b'] }, { items: { first: 'first' } })
    expect(Object.keys(messages.items)).toEqual(['first'])
    expect(format(messages.items.first)).toBe('first')
  })

  // by name, `admin` comes before `en.json` (#836)
  test('files in subfolders are merged after the ones above them', async () => {
    const files = [
      'en.json',
      'admin/en.json',
      'fruits/en.json',
      'user/en.json',
      'user-admin/en.json',
      'admin/nested/en.json',
      'user/nested/en.json',
      'user-admin/nested/en.json'
    ]
    for (const file of files) {
      fs.mkdirSync(join(root, dirname(file)), { recursive: true })
      fs.writeFileSync(join(root, file), JSON.stringify({ [file]: 'text', title: file }))
    }
    const { exports: messages } = await bundleAndRun(
      '@intlify/unplugin-vue-i18n/messages',
      getCurrentTestBundler(),
      { input: './fixtures/bundle-messages.ts', include: [join(root, '**')] }
    )
    const { title, ...others } = messages.en
    expect(Object.keys(others)).toEqual(files)
    expect(format(title)).toBe(files.at(-1))
  })

  test('a key can be the name of a member of `Object.prototype`', async () => {
    const messages = await bundle({ constructor: 'Builder', toString: { valueOf: 'value' } })
    expect(format(messages.constructor)).toBe('Builder')
    expect(format(messages.toString.valueOf)).toBe('value')
  })
})
