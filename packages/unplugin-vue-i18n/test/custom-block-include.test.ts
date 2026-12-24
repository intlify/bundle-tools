import type { MessageCompilerContext } from '@intlify/core-base'

import { compile, createMessageContext } from '@intlify/core-base'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler, isTestFramework } from './utils'

const bundler = getCurrentTestBundler()

function hello({ resource }: any) {
  const fn = compile((resource.en ?? resource).hello, {} as MessageCompilerContext)
  return fn(createMessageContext())
}

// `include` is for the locale files. The blocks of a component are compiled whatever it matches (#792)
describe.each([
  ['import.vue', 'message.json'],
  ['import-yaml.vue', 'message.yaml'],
  ['js-ts-src-ts.vue', 'js-ts-block/messages.ts']
])('a block with `src`: %s', (fixture, src) => {
  test.each([
    ['the file, but not the component', [resolve(__dirname, './fixtures', src)]],
    ['other files', [resolve(__dirname, './fixtures/locales/**')]],
    ['nothing', undefined]
  ])('`include` matches %s', async (_name, include) => {
    const { module } = await bundleAndRun(fixture, bundler, { include })
    expect(module.__i18n.map(hello)).toEqual(['hello world!'])
  })
})

describe.skipIf(isTestFramework('vite'))('custom blocks of vue-loader', () => {
  const include = [resolve(__dirname, './fixtures/locales/**')]

  // Rspack recommends this option. The path of a block with `lang` is then `App.vue.yaml`
  test.each([
    'locale-mix-json.vue',
    'json5.vue',
    'yaml.vue',
    'js-ts-inline-export.vue',
    'import.vue',
    'import-yaml.vue'
  ])('with `experimentalInlineMatchResource`: %s', async fixture => {
    const { module } = await bundleAndRun(fixture, bundler, {
      include,
      vueLoaderOptions: { experimentalInlineMatchResource: true }
    })
    expect(hello(module.__i18n[0])).toBe('hello world!')
  })

  test('are ignored if they are not `<i18n>`', async () => {
    const { module } = await bundleAndRun('other-blocks.vue', bundler, { include })
    expect(module.__i18n.map(hello)).toEqual(['hello world!'])
  })
})
