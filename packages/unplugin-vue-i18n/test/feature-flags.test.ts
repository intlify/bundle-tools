import { rspack } from '@rspack/core'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import webpack from 'webpack'
import { bundleAndRun, getCurrentTestBundler, isTestFramework } from './utils'

async function getFlags(options: Record<string, unknown>) {
  const include = [resolve(__dirname, './fixtures/locales/**')]
  const { module, jsdomError } = await bundleAndRun('feature-flags.mjs', getCurrentTestBundler(), {
    include,
    ...options
  })
  expect(jsdomError).toBeUndefined()
  return module
}

describe('the feature flags of vue-i18n', () => {
  test.each([
    [{}, { fullInstall: true, dropMessageCompiler: false }],
    [{ fullInstall: false }, { fullInstall: false, dropMessageCompiler: false }],
    [{ dropMessageCompiler: true }, { fullInstall: true, dropMessageCompiler: true }]
  ])('with %o', async (options, flags) => {
    expect(await getFlags(options)).toEqual(flags)
  })

  test.skipIf(isTestFramework('vite'))('with a `DefinePlugin` in the config', async () => {
    const { DefinePlugin } = isTestFramework('webpack') ? webpack : rspack
    const plugins = [new DefinePlugin({ __VUE_I18N_FULL_INSTALL__: 'false' })]
    expect(await getFlags({ plugins })).toEqual({ fullInstall: false, dropMessageCompiler: false })
  })
})
