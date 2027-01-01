import type { MessageCompilerContext } from '@intlify/core-base'
import { compile, createMessageContext } from '@intlify/core-base'
import { resolve } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { bundleAndRun, bundleVite } from '../utils'
;[
  {
    testcase: 'import',
    input: './fixtures/bundle-messages.ts',
    fixture: '@intlify/unplugin-vue-i18n/messages'
  }
].forEach(({ testcase, input, fixture }) => {
  // eslint-disable-next-line vitest/valid-title -- ignore
  test(testcase, async () => {
    const options = {
      input,
      strictMessage: false,
      include: [resolve(__dirname, '../fixtures/locales/**')]
    }
    const { exports: messages } = await bundleAndRun(fixture, bundleVite, options)
    ;['en', 'fr', 'ja', 'ko'].forEach(locale => {
      const fn = compile(messages[locale].message, {} as MessageCompilerContext)
      expect(fn(createMessageContext({ named: { n: 3 } }))).toEqual(`3 apples`)
    })
  })
})

describe('no locale resources match `include`', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  test.each([
    ['no files', [resolve(__dirname, '../fixtures/no-locales/**')]],
    ['only other files', [resolve(__dirname, '../fixtures/*.vue')]],
    ['no `include`', undefined]
  ])('%s: the messages are empty, with a warning', async (_, include) => {
    const spyConsoleWarn = vi.spyOn(global.console, 'warn').mockImplementation(() => {})
    const { exports: messages } = await bundleAndRun(
      '@intlify/unplugin-vue-i18n/messages',
      bundleVite,
      { input: './fixtures/bundle-messages.ts', include }
    )
    expect(Object.keys(messages)).toEqual([])
    expect(spyConsoleWarn).toHaveBeenCalledTimes(1)
    expect(spyConsoleWarn).toHaveBeenCalledWith(
      expect.anything(),
      '`@intlify/unplugin-vue-i18n/messages` is imported, but no locale resources match `include`'
    )
  })
})

// the locale of a file is its name
test('import with `onlyLocales`', async () => {
  const { exports: messages } = await bundleAndRun(
    '@intlify/unplugin-vue-i18n/messages',
    bundleVite,
    {
      input: './fixtures/bundle-messages.ts',
      strictMessage: false,
      include: [resolve(__dirname, '../fixtures/locales/**')],
      onlyLocales: ['en', 'ja']
    }
  )
  expect(Object.keys(messages).sort()).toEqual(['en', 'ja'])
})

test('import with `onlyLocales` that leaves no resources', async () => {
  const spyConsoleWarn = vi.spyOn(global.console, 'warn').mockImplementation(() => {})
  try {
    const { exports: messages } = await bundleAndRun(
      '@intlify/unplugin-vue-i18n/messages',
      bundleVite,
      {
        input: './fixtures/bundle-messages.ts',
        strictMessage: false,
        include: [resolve(__dirname, '../fixtures/locales/**')],
        onlyLocales: ['de']
      }
    )
    expect(Object.keys(messages)).toEqual([])
    expect(spyConsoleWarn).toHaveBeenCalledWith(
      expect.anything(),
      '`@intlify/unplugin-vue-i18n/messages` is imported, but no locale resources match `include` and `onlyLocales`'
    )
  } finally {
    spyConsoleWarn.mockRestore()
  }
})
