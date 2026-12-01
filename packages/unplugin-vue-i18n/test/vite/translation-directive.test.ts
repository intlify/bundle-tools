import path from 'node:path'
import { glob } from 'tinyglobby'
import { describe, expect, test } from 'vitest'
import { bundleAndRun, bundleVite } from '../utils'

describe('translation directive', async () => {
  const fixtures = await glob(path.resolve(__dirname, '../fixtures/directives/*.vue'), {
    expandDirectories: false
  })
  fixtures.forEach(fixture => {
    const filename = path.basename(fixture)
    const basename = filename.replace(/\.vue$/, '')
    // eslint-disable-next-line vitest/valid-title -- ignore
    test(basename, async () => {
      const options = {
        target: './fixtures/directives/',
        optimizeTranslationDirective: true
      }
      const mod = await bundleAndRun(filename, bundleVite, options)
      const renderString = mod.module.render.toString() as string
      expect(renderString).toMatchSnapshot()
    })
  })
})

// A production build puts the template of `<script setup>` into `setup()` (inline), where the
// template sees only the variables of the script. The tests above build for development.
describe('translation directive in production', () => {
  test('script-setup-nested-call', async () => {
    const nodeEnv = process.env.NODE_ENV
    // Vite builds for production only when NODE_ENV is `production`, and vitest sets it to `test`
    process.env.NODE_ENV = 'production'
    try {
      const { code } = await bundleVite('script-setup-nested-call.vue', {
        target: './fixtures/directives/',
        optimizeTranslationDirective: true
      })
      // the template is inlined: `setup()` returns the render function
      expect(code).toMatch(/return \(_ctx, _cache\) =>/)
      // what `v-t` calls, e.g. `_ctx.$t` in `toDisplayString(_ctx.$t("hello", {}, {}))`
      const callee = code.match(
        /toDisplayString(?:\$\d+)?\(([\w$.]+|\([^()]*\))\(\s*["']hello["']/
      )?.[1]
      expect(callee).toBe('_ctx.$t')
    } finally {
      process.env.NODE_ENV = nodeEnv
    }
  })
})
