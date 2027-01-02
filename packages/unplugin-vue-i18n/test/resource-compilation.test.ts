import { compile, createMessageContext } from '@intlify/core-base'
import { assign, isFunction } from '@intlify/shared'
import { resolve } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { unpluginFactory } from '../src'
import { bundleAndRun, getCurrentTestBundler, isTestFramework } from './utils'

import type { MessageCompilerContext } from '@intlify/core-base'
import type { UnpluginOptions } from 'unplugin'

let spyConsoleError: any

beforeEach(() => {
  spyConsoleError = vi.spyOn(global.console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  spyConsoleError.mockReset()
  spyConsoleError.mockRestore()
})

const bundler = getCurrentTestBundler()

const options = {
  target: './fixtures/locales/',
  include: [resolve(__dirname, './fixtures/locales/**')]
}

test('json resource', async () => {
  const { module } = await bundleAndRun('ja.json', bundler, options)
  const fn = compile(module.message, {} as MessageCompilerContext)
  // expect(fn.source).toEqual(`@.caml:{'no apples'} | {0} apple | {n} apples`)
  expect(fn(createMessageContext({ named: { n: 3 } }))).toEqual(`3 apples`)
})

test('json5 resource', async () => {
  const { module } = await bundleAndRun('en.json5', bundler, options)
  const fn = compile(module.message, {} as MessageCompilerContext)
  // expect(fn.source).toEqual(`@.caml:{'no apples'} | {0} apple | {n} apples`)
  expect(fn(createMessageContext({ named: { n: 3 } }))).toEqual(`3 apples`)
})

test('yaml resource', async () => {
  const { module } = await bundleAndRun('ko.yaml', bundler, options)
  const fn = compile(module.message, {} as MessageCompilerContext)
  // expect(fn.source).toEqual(`@.caml:{'no apples'} | {0} apple | {n} apples`)
  expect(fn(createMessageContext({ named: { n: 3 } }))).toEqual(`3 apples`)
})

test('yml resource', async () => {
  const { module } = await bundleAndRun('fr.yml', bundler, options)
  const fn = compile(module.message, {} as MessageCompilerContext)
  // expect(fn.source).toEqual(`@.caml:{'no apples'} | {0} apple | {n} apples`)
  expect(fn(createMessageContext({ named: { n: 3 } }))).toEqual(`3 apples`)
})

test('js resource', async () => {
  const { module } = await bundleAndRun('en-KK.mjs', bundler, options)
  const fn = compile(module.message, {} as MessageCompilerContext)
  // expect(fn.source).toEqual(`@.caml:{'no apples'} | {0} apple | {n} apples`)
  expect(fn(createMessageContext({ named: { n: 3 } }))).toEqual(`3 apples`)
})

test.skipIf(!isTestFramework('vite'))('ts resource', async () => {
  const { module } = await bundleAndRun('en-GB.ts', bundler, options)
  const fn = compile(module.message, {} as MessageCompilerContext)
  // expect(fn.source).toEqual(`@.caml:{'no apples'} | {0} apple | {n} apples`)
  expect(fn(createMessageContext({ named: { n: 3 } }))).toEqual(`3 apples`)
})

// On Windows, webpack and Rspack pass the path of a file with `\`, and `include` finds it with `/`
test.skipIf(isTestFramework('vite'))('resource with a path of Windows', () => {
  const framework = isTestFramework('webpack') ? 'webpack' : 'rspack'
  const [plugin] = unpluginFactory(options, { framework } as never) as UnpluginOptions[]
  plugin.buildStart!.call({} as never)

  const path = resolve(__dirname, './fixtures/locales/ja.json')
  expect(plugin.transformInclude!(path)).toBe(true)
  expect(plugin.transformInclude!(path.replaceAll('/', '\\'))).toBe(true)
  expect(plugin.transformInclude!(path.replaceAll('/', '\\').replace('ja.json', 'xx.json'))).toBe(
    false
  )
})

test('dynamical resource with js / ts', async () => {
  const { module } = await bundleAndRun('ka-JP.ts', bundler, {
    ...options,
    allowDynamic: true
  })
  expect(isFunction(module)).toBe(true)
})

test.skipIf(!isTestFramework('vite'))('strict message', async () => {
  let occurred = false
  try {
    const { module } = await bundleAndRun('html.json', bundler, {
      ...options
    })
    console.log(module)
  } catch (_e) {
    occurred = true
  }
  expect(occurred).toBe(true)
})

test('escape message', async () => {
  const { module } = await bundleAndRun(
    'html.json',
    bundler,
    assign(options, {
      strictMessage: false,
      escapeHtml: true
    })
  )
  expect(compile(module.hi, {} as MessageCompilerContext)(createMessageContext())).toBe(
    `&lt;p&gt;hi there!&lt;&#x2F;p&gt;`
  )
  expect(compile(module.alert, {} as MessageCompilerContext)(createMessageContext())).toBe(
    `&lt;script&gt;window.alert(&apos;hi there!&apos;)&lt;&#x2F;script&gt;`
  )
})
