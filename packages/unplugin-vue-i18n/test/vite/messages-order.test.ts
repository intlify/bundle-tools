import fs from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'
import { bundleAndRun, bundleVite } from '../utils'

// The bundle merged the files in the order in which their folders were read, so it changed from build to build
// (#834). The code of the bundle is the same on webpack
test('files in several folders are always merged in the same order', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-order-')))
  try {
    const folders = [...'abcdefghijkl', 'user', 'user-admin']
    const files = [
      'en.json',
      ...folders.map(folder => `${folder}/en.json`),
      ...folders.map(folder => `${folder}/nested/en.json`)
    ]
    for (const file of files.toReversed()) {
      fs.mkdirSync(join(root, dirname(file)), { recursive: true })
      fs.writeFileSync(join(root, file), JSON.stringify({ [file]: 'text' }))
    }

    const { exports: messages } = await bundleAndRun(
      '@intlify/unplugin-vue-i18n/messages',
      bundleVite,
      { input: './fixtures/bundle-messages.ts', include: [join(root, '**')] }
    )
    expect(Object.keys(messages.en)).toEqual(files)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
