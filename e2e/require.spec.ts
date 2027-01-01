import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

// The README loads the plugin with `require()` in the configs of webpack and Rspack.
// These tests load the built files by their names, as an app does, so that they also notice
// a dependency that `require()` cannot load.
const cwd = fileURLToPath(new URL('../packages/unplugin-vue-i18n', import.meta.url))

// Node.js itself has to load them, because Vitest can resolve packages differently
function typeOfRequire(id: string): string {
  const code = `typeof require(${JSON.stringify(id)})`
  return execFileSync(process.execPath, ['--print', code], { cwd, encoding: 'utf8' }).trim()
}

describe('require()', () => {
  test.each(['vite', 'webpack', 'rspack'])('@intlify/unplugin-vue-i18n/%s', entry => {
    expect(typeOfRequire(`@intlify/unplugin-vue-i18n/${entry}`)).toBe('function')
  })

  test.each(['@intlify/unplugin-vue-i18n', '@intlify/bundle-utils'])('%s', id => {
    expect(typeOfRequire(id)).toBe('object')
  })
})
