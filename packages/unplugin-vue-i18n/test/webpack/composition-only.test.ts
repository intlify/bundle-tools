import { expect, test } from 'vitest'
import { bundleAndRun, bundleWebpack } from '../utils'

test.each([
  ['by default', {}, false],
  ['with compositionOnly enabled', { compositionOnly: true }, false],
  ['with compositionOnly disabled', { compositionOnly: false }, true]
] as const)('sets the legacy API flag %s', async (_, options, expected) => {
  const { module, jsdomError } = await bundleAndRun('legacy-api.mjs', bundleWebpack, { ...options })
  expect(jsdomError).toBeUndefined()
  expect(module).toBe(expected)
})
