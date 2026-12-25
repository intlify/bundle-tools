import fs from 'node:fs'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { bundleAndRun, getCurrentTestBundler, isTestFramework } from './utils'

const COMPILED = { type: 0 }

function write(path: string, content: string) {
  fs.mkdirSync(dirname(path), { recursive: true })
  fs.writeFileSync(path, content, 'utf8')
}

// `include` matches only the files in `locales` (#787, #793)
describe('files that a locale file or an `<i18n>` block imports', () => {
  let root: string

  beforeAll(() => {
    root = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'unplugin-vue-i18n-imported-')))
    write(join(root, 'shared/messages.json'), '{ "bye": "bye {name}", "thanks": "thank you" }')
    write(join(root, 'shared/messages.json5'), "{\n  // comment\n  bye: 'bye {name}',\n}")
    write(join(root, 'shared/messages.yaml'), 'bye: bye {name}\nthanks: thank you\n')
    write(join(root, 'shared/constants.js'), "export const appName = 'My App'\n")
    write(join(root, 'shared/messages.js'), "export default { bye: 'bye {name}' }\n")
    write(join(root, 'shared/loader.cjs'), 'module.exports = source => source')
    write(
      join(root, 'shared/yaml-loader.cjs'),
      `module.exports = () => "export default { bye: 'bye {name}' }"`
    )
    write(join(root, 'package.json'), '{ "name": "@my/app", "version": "1.0.0" }')
  })

  afterAll(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  async function bundle(file: string, content: string, options: Record<string, unknown> = {}) {
    write(join(root, file), content)
    const { module, code } = await bundleAndRun(file, getCurrentTestBundler(), {
      target: root,
      include: [join(root, 'locales/**')],
      ...options
    })
    return { module, code }
  }

  const FORMATS = ['json', 'json5', 'yaml']

  test.each(FORMATS)('%s messages are compiled', async format => {
    const { module } = await bundle(
      'locales/messages.js',
      `import shared from '../shared/messages.${format}'\nexport default { ...shared, shared }`
    )
    expect(module).toMatchObject({ bye: COMPILED, shared: { bye: COMPILED } })
  })

  test.each(FORMATS)('%s messages are compiled in a block', async format => {
    const { module } = await bundle(
      'App.vue',
      `<script>
export default {}
</script>
<i18n lang="js">
import shared from './shared/messages.${format}'
export default { en: { ...shared } }
</i18n>
`
    )
    expect(module.__i18n[0].resource.en).toMatchObject({ bye: COMPILED })
  })

  test('YAML messages that look like a JS module are compiled', async () => {
    write(join(root, 'shared/key.yaml'), 'export default {a}: bye {name}\n')
    const { module } = await bundle(
      'locales/key.js',
      "import shared from '../shared/key.yaml'\nexport default { ...shared }"
    )
    expect(module).toMatchObject({ 'export default {a}': COMPILED })
  })

  test('messages of a file that `exclude` matches are compiled', async () => {
    const { module } = await bundle(
      'locales/exclude.js',
      "import shared from '../shared/messages.yaml'\nexport default { ...shared }",
      { include: [join(root, '**')], exclude: [join(root, 'shared/**')] }
    )
    expect(module).toMatchObject({ bye: COMPILED })
  })

  // https://webpack.js.org/guides/asset-management/#customize-parser-of-json-modules
  test.skipIf(isTestFramework('vite'))(
    'messages are compiled if the bundler has its own parser for the format',
    async () => {
      const { module } = await bundle(
        'locales/parser.js',
        "import shared from '../shared/messages.yaml'\nexport default { ...shared }",
        { rules: [{ test: /\.yaml$/, type: 'json', parser: { parse: () => ({}) } }] }
      )
      expect(module).toMatchObject({ bye: COMPILED })
    }
  )

  test.skipIf(isTestFramework('vite'))('a query keeps the parser of the bundler', async () => {
    const { module } = await bundle(
      'locales/query.js',
      "import shared from '../shared/messages.yaml?parser'\nexport default { ...shared }",
      { rules: [{ test: /\.yaml$/, type: 'json', parser: { parse: () => ({ bye: 'parsed' }) } }] }
    )
    expect(module).toEqual({ bye: 'parsed' })
  })

  test.skipIf(isTestFramework('vite'))(
    'the result of another loader for the format does not change',
    async () => {
      const { module } = await bundle(
        'locales/loader.js',
        "import shared from '../shared/messages.yaml'\nexport default { ...shared }",
        { rules: [{ test: /\.yaml$/, use: join(root, 'shared/yaml-loader.cjs') }] }
      )
      expect(module).toEqual({ bye: 'bye {name}' })
    }
  )

  test('the app gets the same file from the bundler', async () => {
    write(
      join(root, 'locales/app.js'),
      "import shared from '../shared/messages.json'\nexport default { ...shared }"
    )
    const { module } = await bundle(
      'app.js',
      `import shared from './shared/messages.json'
import locale from './locales/app.js'
export default { shared, locale }`
    )
    expect(module).toMatchObject({ shared: { bye: 'bye {name}' }, locale: { bye: COMPILED } })
  })

  test('JSON data is left to the bundler', async () => {
    const { module } = await bundle(
      'locales/data.js',
      `import pkg from '../package.json'
const version = \`v\${pkg.version}\`
export default { version }`
    )
    expect(module).toEqual({ version: 'v1.0.0' })
  })

  test.skipIf(isTestFramework('vite'))('YAML data is left to the bundler', async () => {
    const { module } = await bundle(
      'locales/yaml-data.js',
      `import data from '../shared/messages.yaml'
const version = \`v\${data.version}\`
export default { version }`,
      {
        rules: [{ test: /\.yaml$/, type: 'json', parser: { parse: () => ({ version: '1.0.0' }) } }]
      }
    )
    expect(module).toEqual({ version: 'v1.0.0' })
  })

  test.each([
    '../shared/messages.json?from=en.json',
    '../shared/messages.js?intlify-imported',
    ...(isTestFramework('vite') ? [] : ['../shared/loader.cjs!../shared/messages.json'])
  ])('%s is left to the bundler', async source => {
    const { module } = await bundle(
      'locales/request.js',
      `import shared from '${source}'\nexport default { ...shared }`
    )
    expect(module).toMatchObject({ bye: 'bye {name}' })
  })

  // Vite does not support this
  test.skipIf(isTestFramework('vite'))('the text of a file is left to the bundler', async () => {
    const { module } = await bundle(
      'locales/text.js',
      "import text from '../shared/messages.yaml' with { type: 'text' }\nexport default { text }"
    )
    expect(module).toEqual({ text: 'bye: bye {name}\nthanks: thank you\n' })
  })

  test('JS modules are left to the bundler', async () => {
    const { module } = await bundle(
      'locales/constants.js',
      "import { appName } from '../shared/constants.js'\nexport default { appName }"
    )
    expect(module).toEqual({ appName: 'My App' })
  })

  test('a file that `include` matches is not bundled twice', async () => {
    write(join(root, 'locales/shared.json'), '{ "bye": "bye {name}" }')
    const { module, code } = await bundle(
      'locales/twice.js',
      "import shared from './shared.json'\nexport default { ...shared }"
    )
    expect(module).toMatchObject({ bye: COMPILED })
    expect(code).not.toContain('intlify-imported')
  })
})
