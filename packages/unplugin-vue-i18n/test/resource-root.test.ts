import type { MessageCompilerContext } from '@intlify/core-base'

import { compile, createMessageContext } from '@intlify/core-base'
import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler } from './utils'

const bundler = getCurrentTestBundler()

function bundleMessages(include: string) {
  return bundleAndRun('@intlify/unplugin-vue-i18n/messages', bundler, {
    input: './fixtures/bundle-messages.ts',
    include: [resolve(__dirname, include)]
  })
}

test('empty locale resource is treated as an empty object', async () => {
  // https://github.com/intlify/bundle-tools/issues/374
  const { exports: messages } = await bundleMessages('./fixtures/locales-empty/**')
  expect(messages.ja).toEqual({})

  const fn = compile(messages.en.hello, {} as MessageCompilerContext)
  expect(fn(createMessageContext())).toEqual('hello')
})

test('non-object locale resource fails the build with the file name', async () => {
  await expect(bundleMessages('./fixtures/locales-scalar/**')).rejects.toThrowError(
    // on Windows, webpack and Rspack give the path with `\`
    /but got a string in .*locales-scalar[\\/]ja\.yaml/
  )
})

test('empty i18n custom block is treated as an empty object', async () => {
  const { module } = await bundleAndRun('root-empty.vue', bundler)
  expect(module.__i18n.pop().resource).toEqual({})
})

test('null i18n custom block is treated as an empty object', async () => {
  const { module } = await bundleAndRun('root-null.vue', bundler)
  expect(module.__i18n.pop().resource).toEqual({})
})

test('array i18n custom block fails the build with the file name', async () => {
  await expect(bundleAndRun('root-array.vue', bundler)).rejects.toThrowError(
    /but got an array in the i18n custom block of .*root-array\.vue/
  )
})

test('i18n custom block with more than one yaml document fails the build', async () => {
  await expect(bundleAndRun('root-multi-doc.vue', bundler)).rejects.toThrowError(
    /but got 2 documents in the i18n custom block of .*root-multi-doc\.vue/
  )
})

test('onlyLocales keeps the messages of yaml that ends with an empty document', async () => {
  const { module } = await bundleAndRun('root-trailing-doc.vue', bundler, {
    onlyLocales: ['en']
  })

  const fn = compile(module.__i18n.pop().resource.en.hello, {} as MessageCompilerContext)
  expect(fn(createMessageContext())).toEqual('hello')
})
