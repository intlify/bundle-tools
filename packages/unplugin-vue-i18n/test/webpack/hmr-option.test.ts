import { resolve } from 'node:path'
import { expect, test, vi } from 'vitest'
import { bundleAndRun, bundleWebpack } from '../utils'

test('`hmr` option warns that it works on Vite only', async () => {
  const spyConsoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const bundle = (hmr?: boolean) =>
    bundleAndRun('@intlify/unplugin-vue-i18n/messages', bundleWebpack, {
      input: './fixtures/bundle-messages.ts',
      include: [resolve(__dirname, '../fixtures/locales/en.json5')],
      hmr
    })
  const warning = '`hmr` option works on Vite only'
  try {
    await bundle()
    expect(spyConsoleWarn).not.toHaveBeenCalledWith(expect.anything(), warning)
    await bundle(true)
    expect(spyConsoleWarn).toHaveBeenCalledWith(expect.anything(), warning)
  } finally {
    spyConsoleWarn.mockRestore()
  }
})
