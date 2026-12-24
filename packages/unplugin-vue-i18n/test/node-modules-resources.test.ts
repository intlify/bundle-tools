import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { createServer as createServer6 } from 'rollup-vite'
import { createServer as createServer8 } from 'vite'
import { afterEach, describe, expect, test } from 'vitest'
import vueI18n from '../src/vite'
import { isTestFramework } from './utils'

interface DevServer {
  listen: () => Promise<unknown>
  close: () => Promise<void>
  transformRequest: (url: string) => Promise<{ code: string } | null>
}

const CREATE_SERVERS = {
  vite6: createServer6,
  vite8: createServer8
} as unknown as Record<string, (config: object) => Promise<DevServer>>

const BUNDLE = '\0@intlify/unplugin-vue-i18n/messages'
const COMPILED = /"hello": \{"type":0,/

function write(path: string, content: string) {
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, content, 'utf8')
}

describe.skipIf(!isTestFramework('vite'))('locale files in `node_modules`', () => {
  const cleanups: (() => unknown)[] = []

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0)) await cleanup()
  })

  // Vite adds `?v=` to the URLs of the JS and TS files, so that the browser caches them
  test('are compiled on the dev server', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-modules-')))
    cleanups.push(() => fs.rmSync(root, { recursive: true, force: true }))
    const locales = join(root, 'node_modules/@my/locales')
    write(join(locales, 'en.js'), "export default { hello: 'hello {name}' }\n")
    write(
      join(locales, 'ja.ts'),
      "import shared from './shared/ja.json5'\nexport default { ...shared }\n"
    )
    // `include` does not match it, but a locale file imports it
    write(join(locales, 'shared/ja.json5'), "{ hello: 'こんにちは {name}' }\n")
    write(join(root, 'main.js'), "import '@intlify/unplugin-vue-i18n/messages'\n")

    const createServer = CREATE_SERVERS[process.env.TEST_VITE_TYPE || 'vite8']
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      server: { port: 0, strictPort: false },
      plugins: [vue(), vueI18n({ include: [join(locales, '*.{js,ts}')] })]
    })
    cleanups.unshift(() => server.close())
    await server.listen()

    const load = async (url: string) => (await server.transformRequest(url))?.code ?? ''
    const urlOf = (code: string, name: string) =>
      code.match(new RegExp(`"(/node_modules/@my/locales/${name}[^"]*)"`))?.[1] ?? ''
    await load('/main.js')
    const bundle = await load(BUNDLE)

    const en = urlOf(bundle, 'en.js')
    expect(en).toContain('?v=')
    expect(await load(en)).toMatch(COMPILED)

    const ja = urlOf(bundle, 'ja.ts')
    expect(ja).toContain('?v=')
    expect(await load(urlOf(await load(ja), 'shared/ja.json5'))).toMatch(COMPILED)
  })
})
