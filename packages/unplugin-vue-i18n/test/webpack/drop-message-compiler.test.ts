import { expect, test } from 'vitest'
import { bundleAndRun, bundleWebpack } from '../utils'

test.each([
  ['by default', {}, false],
  ['with dropMessageCompiler enabled', { dropMessageCompiler: true }, true],
  ['with dropMessageCompiler disabled', { dropMessageCompiler: false }, false]
] as const)('sets the message compiler flag %s', async (_, options, expected) => {
  const { module, jsdomError } = await bundleAndRun('drop-message-compiler.mjs', bundleWebpack, {
    ...options
  })
  expect(jsdomError).toBeUndefined()
  expect(module).toBe(expected)
})
