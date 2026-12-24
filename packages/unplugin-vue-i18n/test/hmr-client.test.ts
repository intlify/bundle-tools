import { generateJavaScript } from '@intlify/bundle-utils'
import { compileFunction } from 'node:vm'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createI18n } from 'vue-i18n'
import { genBundleHmrCode, genImportsHmrCode, HMR_CLIENT_CODE } from '../src/core/hmr'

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
const MERGED = 'the messages are not used as is, but merged or copied'

// The code that locale modules call on the page, with the hook of the installed vue-i18n, so that a version of
// vue-i18n that changes the hook fails here
describe('replaceMessages', () => {
  let page = 0
  let hmr: HmrClient
  const disposes: (() => void)[] = []

  // every test has its own page
  beforeEach(async () => {
    const code = `${HMR_CLIENT_CODE}// ${page++}`
    hmr = await import(/* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`)
  })

  afterEach(() => {
    for (const dispose of disposes.splice(0)) dispose()
    vi.unstubAllGlobals()
  })

  function i18nWith(messages: Messages) {
    const i18n = createI18n({ locale: 'en', messages: messages as Record<string, never> })
    disposes.push(() => i18n.dispose())
    return i18n.global
  }

  // a module of the locale file at `PATH`, which returns what it exports
  function load(messages: Messages): Messages {
    hmr.addResource(PATH, messages)
    return messages
  }

  // a change of the locale file at `PATH`
  function change(messages: Messages): string | undefined {
    return hmr.replaceMessages(PATH, load(messages))
  }

  // runs the code of a `messages` bundle, and returns what it exports
  function bundleOf(...sources: [locale: string, resource: Messages][]): Messages {
    const args = {
      resources: sources.map(([, resource]) => resource),
      mergeDeep: (target: Messages, ...objects: Record<string, Messages>[]) => {
        for (const [locale, messages] of objects.flatMap(object => Object.entries(object))) {
          target[locale] = { ...(target[locale] as Messages), ...messages }
        }
        return target
      },
      addBundle: hmr.addBundle,
      hot: { dispose: (callback: () => void) => disposes.push(callback) }
    }
    const code = genBundleHmrCode(
      sources.map(([locale], i) => `[${JSON.stringify(locale)}, resources[${i}]]`)
    )
      .replace(/^import .*/m, '')
      .replace(/^export .*/m, '')
      .replaceAll('import.meta.hot', 'hot')
    const run = compileFunction(`${code}\nreturn messages`, Object.keys(args))
    return run(...Object.values(args))
  }

  // runs the code of another locale file, which imports `paths`, and returns what Vite calls when that file is no
  // longer on the page
  async function importerOf(...paths: string[]): Promise<() => void> {
    const imports = paths.map((path, i) => `import messages${i} from ${JSON.stringify(path)}\n`)
    const context = { resolve: (id: string) => Promise.resolve({ id }) }
    const { ast } = generateJavaScript(`${imports.join('')}export default {}`, {})
    const code = await genImportsHmrCode(context, '/src/locales/other.ts', '.ts', ast)
    let prune = () => {}
    const args = {
      __intlifySetImports: hmr.setImports,
      hot: { prune: (callback: () => void) => (prune = callback) }
    }
    const body = code.replace(/^import .*/m, '').replaceAll('import.meta.hot', 'hot')
    compileFunction(body, Object.keys(args))(...Object.values(args))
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
    const messages = load({ hi: 'old' })
    const composer = i18nWith(bundleOf(['en', messages], ['en', { other: 'other' }]))
    for (const hi of ['new', 'newer']) {
      expect(change({ hi })).toBeUndefined()
      expect([composer.t('hi'), composer.t('other')]).toEqual([hi, 'other'])
    }
  })

  test('replaces each locale of a bundle that has the file, such as by a symbolic link', () => {
    const messages = load({ hi: 'old' })
    const composer = i18nWith(bundleOf(['en', messages], ['en-US', messages]))
    expect(change({ hi: 'new' })).toBeUndefined()
    expect(composer.t('hi')).toBe('new')
    expect(composer.t('hi', {}, { locale: 'en-US' })).toBe('new')
  })

  test('replaces both the messages of the file and the locale of a bundle', () => {
    const messages = load({ hi: 'old' })
    const composers = [i18nWith(bundleOf(['en', messages])), i18nWith({ en: messages })]
    expect(change({ hi: 'new' })).toBeUndefined()
    expect(composers.map(({ t }) => t('hi'))).toEqual(['new', 'new'])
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
    for (let i = 0; i < 2; i++) expect(hmr.replaceMessages(PATH, messages)).toBeUndefined()
    expect(t('hi')).toBe('new')
  })

  test('gives the new messages to a component that is mounted later with the old ones', () => {
    const messages = load({ hi: 'old' })
    i18nWith(bundleOf(['en', messages]))
    expect(change({ hi: 'new' })).toBeUndefined()
    // the module that imports the file keeps its old export
    expect(i18nWith({ en: messages }).t('hi')).toBe('new')
  })

  test('goes on to the importers if nothing holds the messages as is', () => {
    i18nWith({ en: { ...load({ hi: 'old' }) } })
    expect(change({ hi: 'new' })).toBe(MERGED)
  })

  test('goes on to the importers if vue-i18n holds a copy, also with another use that is replaced', () => {
    // a copy of the file, and a bundle that is held as is
    const messages = load({ hi: 'old' })
    i18nWith(bundleOf(['en', messages]))
    i18nWith({ en: messages }).mergeLocaleMessage('en', { extra: 'extra' })
    expect(change({ hi: 'new' })).toBe(MERGED)
  })

  test('goes on to the importers if vue-i18n holds a copy of a bundle, also with another use that is replaced', () => {
    const messages = load({ hi: 'old' })
    i18nWith({ en: messages })
    i18nWith(bundleOf(['en', messages])).mergeLocaleMessage('en', { extra: 'extra' })
    expect(change({ hi: 'new' })).toBe(MERGED)
  })

  test('goes on to the importers if the app merges a bundle, also with another use that is replaced', () => {
    const messages = load({ hi: 'old' })
    i18nWith({ en: { ...(bundleOf(['en', messages]).en as Messages) } })
    i18nWith({ en: messages })
    expect(change({ hi: 'new' })).toBe(MERGED)
  })

  test('goes on to the importers if a locale is added to a file keyed by locale', () => {
    i18nWith(load({ en: { hi: 'old' } }))
    expect(change({ en: { hi: 'new' }, ja: { hi: '新' } })).toBe(MERGED)
  })

  test('goes on to the importers while another locale file imports the file', async () => {
    const reason = 'another locale file or an <i18n> block imports the messages'
    const changeOnPage = () => {
      i18nWith({ en: load({ hi: 'old' }) })
      return change({ hi: 'new' })
    }
    await importerOf(PATH)
    expect(changeOnPage()).toBe(reason)
    // the other file is updated, and no longer imports the file
    await importerOf()
    expect(changeOnPage()).toBeUndefined()
    // it imports the file again, and is then removed from the page
    const remove = await importerOf(PATH)
    expect(changeOnPage()).toBe(reason)
    remove()
    expect(changeOnPage()).toBeUndefined()
  })

  test('goes on to the importers without the hook, or with the hook of another version', () => {
    load({ hi: 'old' })
    vi.stubGlobal('__VUE_I18N_HMR_RUNTIME__', undefined)
    expect(change({ hi: 'new' })).toContain('has no HMR hook')
    vi.stubGlobal('__VUE_I18N_HMR_RUNTIME__', { version: 2 })
    expect(change({ hi: 'newer' })).toContain('has another version')
  })
})
