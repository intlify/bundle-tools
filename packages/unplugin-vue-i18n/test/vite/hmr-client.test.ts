import { generateJavaScript } from '@intlify/bundle-utils'
import { compileFunction } from 'node:vm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import {
  genBundleCode,
  genImportsHmrCode,
  genResourceHmrCode,
  HMR_CLIENT_CODE
} from '../../src/core/hmr'

type Messages = Record<string, unknown>
type HmrClient = {
  addResource: (path: string, resource: Messages) => void
  setImports: (id: string, paths: string[]) => void
  addBundle: (update: unknown) => () => void
  replaceMessages: (path: string, next: Messages) => string | undefined
}

// vue-i18n has the hook only in browsers, which it checks when it is loaded
vi.hoisted(() => {
  Object.assign(globalThis, { window: {} })
})

const PATH = '/src/locales/en.json'
// the module of the same file that the `messages` bundle imports
const BUNDLED = `${PATH}?intlify-messages`
const MERGED = '[unplugin-vue-i18n] the messages are not used as is, but merged or copied'

// The code that locale modules call on the page, with the hook of the installed vue-i18n, so that a version of
// vue-i18n that changes the hook fails here
describe('replaceMessages', () => {
  let page = 0
  let hmr: HmrClient
  // what Vite calls when a module of the locale file changes, by the id of the module
  let accepts: Map<string, (mod: { default: Messages }) => void>
  let invalidated: string | undefined
  const disposes: (() => void)[] = []

  // every test has its own page
  beforeEach(async () => {
    const code = `${HMR_CLIENT_CODE}// ${page++}`
    hmr = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`)
    accepts = new Map()
  })

  afterEach(() => {
    disposeAll()
    vi.unstubAllGlobals()
  })

  function disposeAll() {
    for (const dispose of disposes.splice(0)) dispose()
  }

  function i18nWith(messages: Messages) {
    const i18n = createI18n({
      legacy: false,
      locale: 'en',
      messages: messages as Record<string, never>
    })
    disposes.push(() => i18n.dispose())
    return i18n.global
  }

  // runs the code of a module with what it imports
  function run<T>(code: string, args: Record<string, unknown>): T {
    const body = code.replaceAll(/^(?:import|export) .*/gm, '').replaceAll('import.meta.hot', 'hot')
    return compileFunction(body, Object.keys(args))(...Object.values(args))
  }

  // runs the code of a module of the locale file, and returns what it exports
  function load(messages: Messages, id = PATH): Messages {
    run(genResourceHmrCode({}, id), {
      resource: messages,
      __intlifyAddResource: hmr.addResource,
      __intlifyReplaceMessages: hmr.replaceMessages,
      hot: {
        accept: (callback: (mod: { default: Messages }) => void) => accepts.set(id, callback),
        invalidate: (message: string) => (invalidated = message)
      }
    })
    return messages
  }

  // a change of the module. Returns why the update goes on to the modules that import the file, if it does
  function change(messages: Messages, id = PATH): string | undefined {
    const accept = accepts.get(id)!
    invalidated = undefined
    accept({ default: load(messages, id) })
    return invalidated
  }

  function mergeDeep(target: Messages, ...sources: Messages[]): Messages {
    for (const [key, value] of sources.flatMap(source => Object.entries(source))) {
      target[key] =
        typeof value === 'object'
          ? mergeDeep((target[key] ?? {}) as Messages, value as Messages)
          : value
    }
    return target
  }

  // runs the code of a `messages` bundle, and returns a function that reads what it exports at that time
  function exportOf(...sources: [locale: string, resource: Messages][]): () => Messages {
    const code = genBundleCode(
      sources.map(([locale]) => [locale, PATH]),
      true
    )
    return run(`${code}\nreturn () => messages`, {
      ...Object.fromEntries(sources.map(([, resource], i) => [`resource${i}`, resource])),
      mergeDeep,
      addBundle: hmr.addBundle,
      hot: { dispose: (callback: () => void) => disposes.push(callback) }
    })
  }
  const bundleOf = (...sources: [locale: string, resource: Messages][]) => exportOf(...sources)()

  // runs the code of another locale file, which imports `paths`, and returns what Vite calls when that file is no
  // longer on the page
  async function importerOf(id: string, ...paths: string[]): Promise<() => void> {
    const imports = paths.map((path, i) => `import messages${i} from ${JSON.stringify(path)}\n`)
    const context = { resolve: (id: string) => Promise.resolve({ id }) }
    const { ast } = await generateJavaScript(`${imports.join('')}export default {}`, {})
    const code = await genImportsHmrCode(context, id, '.ts', ast)
    let prune = () => {}
    run(code, {
      __intlifySetImports: hmr.setImports,
      hot: { prune: (callback: () => void) => (prune = callback) }
    })
    return () => prune()
  }

  test('replaces the messages of the file that composers hold as is', () => {
    const messages = load({ hi: 'old' })
    const composers = [i18nWith({ en: messages }), i18nWith({ en: messages })]
    for (const hi of ['new', 'newer']) {
      expect(change({ hi })).toBeUndefined()
      expect(composers.map(({ t }) => t('hi'))).toEqual([hi, hi])
    }
  })

  test('replaces the messages of a file keyed by locale', () => {
    const composer = i18nWith(load({ en: { hi: 'old' } }))
    expect(change({ en: { hi: 'new' } })).toBeUndefined()
    expect(composer.t('hi')).toBe('new')
  })

  test('replaces the locale of a bundle that has the file', () => {
    const messages = load({ hi: 'old' }, BUNDLED)
    const composer = i18nWith(bundleOf(['en', messages], ['en', { other: 'the other' }]))
    for (const hi of ['new', 'newer']) {
      expect(change({ hi }, BUNDLED)).toBeUndefined()
      expect([composer.t('hi'), composer.t('other')]).toEqual([hi, 'the other'])
    }
  })

  test('replaces each locale of a bundle that has the file, such as by a symbolic link', () => {
    const messages = load({ hi: 'old' }, BUNDLED)
    const composer = i18nWith(bundleOf(['en', messages], ['en-US', messages]))
    expect(change({ hi: 'new' }, BUNDLED)).toBeUndefined()
    expect(composer.t('hi')).toBe('new')
    expect(composer.t('hi', {}, { locale: 'en-US' })).toBe('new')
  })

  test('exports the new messages from a bundle to the modules that are loaded later', () => {
    const exported = exportOf(['en', load({ hi: 'old' }, BUNDLED)], ['ja', { hi: 'ja' }])
    i18nWith({ en: exported().en })
    expect(change({ hi: 'new' }, BUNDLED)).toBeUndefined()
    expect(exported()).toEqual({ en: { hi: 'new' }, ja: { hi: 'ja' } })
  })

  test('forgets a bundle that Vite disposes of', () => {
    const messages = load({ hi: 'old' }, BUNDLED)
    bundleOf(['en', messages])
    disposeAll()
    const composer = i18nWith(bundleOf(['en', messages]))
    expect(change({ hi: 'new' }, BUNDLED)).toBeUndefined()
    expect(composer.t('hi')).toBe('new')
  })

  test('replaces the module of a bundle and the one that the app imports on their own', () => {
    const composers = [
      i18nWith(bundleOf(['en', load({ hi: 'old' }, BUNDLED)])),
      i18nWith({ en: load({ hi: 'old' }) })
    ]
    const texts = () => composers.map(({ t }) => t('hi'))
    expect(change({ hi: 'new' }, BUNDLED)).toBeUndefined()
    expect(texts()).toEqual(['new', 'old'])
    expect(change({ hi: 'new' })).toBeUndefined()
    expect(texts()).toEqual(['new', 'new'])
  })

  test('replaces the messages of every module of the file', () => {
    const composers = [i18nWith({ en: load({ hi: 'old' }) })]
    expect(change({ hi: 'new' })).toBeUndefined()
    // a component is updated and imports the file, which Vite loads again under another URL
    composers.push(i18nWith({ en: load({ hi: 'new' }) }))
    expect(change({ hi: 'newer' })).toBeUndefined()
    expect(composers.map(({ t }) => t('hi'))).toEqual(['newer', 'newer'])
  })

  // Vite also sends the update for each changed file that this one imports
  test('ignores an update that is already done', () => {
    const { t } = i18nWith({ en: load({ hi: 'old' }) })
    const messages = load({ hi: 'new' })
    for (let i = 0; i < 2; i++) accepts.get(PATH)!({ default: messages })
    expect(invalidated).toBeUndefined()
    expect(t('hi')).toBe('new')
  })

  test('gives the new messages to a component that is mounted later with the old ones', () => {
    const messages = load({ hi: 'old' })
    i18nWith({ en: messages })
    expect(change({ hi: 'new' })).toBeUndefined()
    // the module that imports the file keeps its old export
    expect(i18nWith({ en: messages }).t('hi')).toBe('new')
  })

  test('goes on to the importers if nothing holds the messages as is', () => {
    i18nWith({ en: { ...load({ hi: 'old' }) } })
    expect(change({ hi: 'new' })).toBe(MERGED)
  })

  // vue-i18n v11 writes into the messages that it gets
  test('goes on to the importers if vue-i18n merged other messages into the ones of the file', () => {
    const messages = load({ hi: 'old' })
    i18nWith({ en: messages }).mergeLocaleMessage('en', { extra: 'extra' })
    expect(change({ hi: 'new' })).toBe(MERGED)
  })

  test('goes on to the importers if vue-i18n merged other messages into a bundle', () => {
    const composer = i18nWith(bundleOf(['en', load({ hi: 'old' }, BUNDLED)]))
    composer.mergeLocaleMessage('en', { extra: 'extra' })
    expect(change({ hi: 'new' }, BUNDLED)).toBe(MERGED)
  })

  test('goes on to the importers if the app merges a locale of a bundle, also if it uses another as is', () => {
    const resource = load({ hi: 'old' }, BUNDLED)
    const messages = bundleOf(['en', resource], ['en-US', resource])
    i18nWith({ ...messages, en: { ...(messages.en as Messages) } })
    expect(change({ hi: 'new' }, BUNDLED)).toBe(MERGED)
  })

  // vue-i18n v11 sets the messages of a locale in the object that the bundle exports
  test('goes on to the importers if the app sets other messages for the locale of a bundle', () => {
    const composer = i18nWith(bundleOf(['en', load({ hi: 'old' }, BUNDLED)]))
    composer.setLocaleMessage('en', { hi: 'app' })
    expect(change({ hi: 'new' }, BUNDLED)).toBe(MERGED)
    expect(composer.t('hi')).toBe('app')
  })

  test('goes on to the importers if a locale is added to a file keyed by locale', () => {
    i18nWith(load({ en: { hi: 'old' } }))
    expect(change({ en: { hi: 'new' }, ja: { hi: '新' } })).toBe(MERGED)
  })

  test('goes on to the importers while another locale file imports the file', async () => {
    const reason = '[unplugin-vue-i18n] another locale file or an <i18n> block imports the messages'
    const changeOnPage = () => {
      i18nWith({ en: load({ hi: 'old' }) })
      return change({ hi: 'new' })
    }
    await importerOf('/fr.ts', PATH)
    expect(changeOnPage()).toBe(reason)
    // the other file is updated, and no longer imports the file
    await importerOf('/fr.ts')
    expect(changeOnPage()).toBeUndefined()
    // two files import it, and are removed from the page one after the other
    const removes = [await importerOf('/fr.ts', PATH), await importerOf('/de.ts', PATH)]
    for (const remove of removes) {
      expect(changeOnPage()).toBe(reason)
      remove()
    }
    expect(changeOnPage()).toBeUndefined()
  })

  test('replaces the module of a bundle while another locale file imports the file', async () => {
    const composer = i18nWith(bundleOf(['en', load({ hi: 'old' }, BUNDLED)]))
    await importerOf('/fr.ts', PATH)
    expect(change({ hi: 'new' }, BUNDLED)).toBeUndefined()
    expect(composer.t('hi')).toBe('new')
  })

  test('goes on to the importers without the hook, or with the hook of another version', () => {
    load({ hi: 'old' })
    vi.stubGlobal('__VUE_I18N_HMR_RUNTIME__', undefined)
    expect(change({ hi: 'new' })).toContain('has no HMR hook')
    vi.stubGlobal('__VUE_I18N_HMR_RUNTIME__', { version: 2 })
    expect(change({ hi: 'newer' })).toContain('has another version')
  })
})
