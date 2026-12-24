import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler, isTestFramework } from './utils'

// The merge in the bundle called itself once for each file, and passed all the files that were left
// as arguments. So a bundle of about 440 files exceeded the call stack (#778). The code of the bundle is
// the same on webpack and rspack, which take longer for this many files
test.skipIf(!isTestFramework('vite'))(
  'import with a lot of resources',
  { timeout: 30_000 },
  async () => {
    const root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-many-')))
    try {
      const names = Array.from({ length: 300 }, (_, i) => `namespace${i}`)
      for (const name of names) {
        fs.mkdirSync(join(root, name))
        for (const locale of ['en', 'ja']) {
          fs.writeFileSync(join(root, name, `${locale}.json`), JSON.stringify({ [name]: 'text' }))
        }
      }

      const { exports: messages, jsdomError } = await bundleAndRun(
        '@intlify/unplugin-vue-i18n/messages',
        getCurrentTestBundler(),
        { input: './fixtures/bundle-messages.ts', include: [join(root, '**')] }
      )
      expect(jsdomError).toBeUndefined()
      expect(Object.keys(messages.en).sort()).toEqual([...names].sort())
      expect(Object.keys(messages.ja).sort()).toEqual([...names].sort())
    } finally {
      fs.rmSync(root, { recursive: true, force: true })
    }
  }
)
