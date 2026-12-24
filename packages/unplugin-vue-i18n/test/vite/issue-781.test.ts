import vue from '@vitejs/plugin-vue'
import fs from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { createServer as createServer6 } from 'rollup-vite'
import { createServer as createServer8 } from 'vite'
import { createServer as createServer7 } from 'vite7'
import { afterEach, expect, test } from 'vitest'
import vueI18n from '../../src/vite'

type DevServer = {
  listen: () => Promise<unknown>
  close: () => Promise<void>
  httpServer: { address: () => { port: number } }
}

const CREATE_SERVERS = {
  vite6: createServer6,
  vite7: createServer7,
  vite8: createServer8
} as unknown as Record<string, (config: object) => Promise<DevServer>>

let root: string | undefined
let server: DevServer | undefined

afterEach(async () => {
  await server?.close()
  if (root) fs.rmSync(root, { recursive: true, force: true })
  server = undefined
  root = undefined
})

// With `server.fs.strict: 'extended'`, Vite 8.4 and later refuse ids that contain `:`, unless they start with
// `\0`. `preTransformRequests` hides this for static imports. Older versions take `'extended'` as `true`
test.for([
  ['static', "import messages from '@intlify/unplugin-vue-i18n/messages'"],
  ['dynamic', "const { default: messages } = await import('@intlify/unplugin-vue-i18n/messages')"]
])(
  "the messages bundle is served with `server.fs.strict: 'extended'` (%s import)",
  async ([, source]) => {
    root = fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-781-')))
    fs.mkdirSync(join(root, 'locales'))
    fs.writeFileSync(join(root, 'locales/en.json'), '{ "greeting": "hello" }\n')
    fs.writeFileSync(join(root, 'main.js'), `${source}\nconsole.log(messages)\n`)

    server = await CREATE_SERVERS[process.env.TEST_VITE_TYPE || 'vite8']({
      root,
      configFile: false,
      logLevel: 'silent',
      server: {
        host: '127.0.0.1',
        port: 0,
        strictPort: false,
        preTransformRequests: false,
        fs: { strict: 'extended' }
      },
      plugins: [vue(), vueI18n({ include: [join(root, 'locales/**')] })]
    })
    await server.listen()

    const get = (url: string) =>
      fetch(`http://127.0.0.1:${server!.httpServer.address().port}${url}`)
    const main = await (await get('/main.js')).text()
    const bundle = main.match(/["'](\/@id\/[^"']+\/messages)["']/)?.[1]
    expect(bundle).toBe('/@id/__x00__@intlify/unplugin-vue-i18n/messages')

    const response = await get(bundle!)
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('hello')
  }
)
