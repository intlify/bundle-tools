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
      const messages = { [file]: 'text', title: `title of ${file}` }
      fs.writeFileSync(join(root, file), JSON.stringify(messages))
    }

    const { exports: messages } = await bundleAndRun(
      '@intlify/unplugin-vue-i18n/messages',
      bundleVite,
      { input: './fixtures/bundle-messages.ts', include: [join(root, '**')] }
    )
    const { title, ...others } = messages.en
    expect(Object.keys(others)).toEqual(files)
    // the message of the last file is used
    expect(JSON.stringify(title)).toContain(`title of ${files.at(-1)}`)
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
