import { createUsedKeysCollector } from '../src/core/collector'

describe('UsedKeysCollector', () => {
  describe('addKey / shouldKeepKey', () => {
    test('keeps exact match keys', () => {
      const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'keep-all' })
      collector.addKey('hello')
      collector.addKey('nested.greeting')
      expect(collector.shouldKeepKey('hello')).toBe(true)
      expect(collector.shouldKeepKey('nested.greeting')).toBe(true)
      expect(collector.shouldKeepKey('unused')).toBe(false)
    })

    test('keeps an array if one of its items is used', () => {
      const collector = createUsedKeysCollector({})
      collector.addKey('list.0')
      collector.addKey('pages[1].titles[0]')
      collector.addKey('errors.404.tips.0')
      expect(collector.shouldKeepKey('list')).toBe(true)
      expect(collector.shouldKeepKey('pages')).toBe(true)
      expect(collector.shouldKeepKey('errors.404.tips')).toBe(true)
      expect(collector.shouldKeepKey('errors.404.title')).toBe(false)
      expect(collector.shouldKeepKey('lists')).toBe(false)
    })

    test('takes a long string only as it is', () => {
      const collector = createUsedKeysCollector({})
      collector.addKey('1.5.25 '.repeat(1000))
      expect(collector.usedKeys.size).toBe(1)
    })

    test('takes the other forms of a key', () => {
      const collector = createUsedKeysCollector({})
      collector.addKey('nav["home"].title')
      collector.addKey("nav['two words']")
      expect(collector.shouldKeepKey('nav.home.title')).toBe(true)
      expect(collector.shouldKeepKey('nav.two words')).toBe(true)
      expect(collector.shouldKeepKey('nav.home')).toBe(false)
      // the messages can also have such a key
      expect(collector.shouldKeepKey("nav['two words']")).toBe(true)
    })

    test('takes keys that are added after an answer', () => {
      const collector = createUsedKeysCollector({})
      expect(collector.shouldKeepKey('hello')).toBe(false)
      collector.addKey('hello')
      expect(collector.shouldKeepKey('hello')).toBe(true)
      expect(collector.shouldKeepKey('nav.home')).toBe(false)
      collector.addTree('nav')
      expect(collector.shouldKeepKey('nav.home')).toBe(true)
      expect(collector.shouldKeepKey('status.on')).toBe(false)
      collector.addPattern(['status.', undefined])
      expect(collector.shouldKeepKey('status.on')).toBe(true)
    })
  })

  describe('addTree', () => {
    test('keeps all keys below it', () => {
      const collector = createUsedKeysCollector({})
      collector.addTree('pages[0].nav')
      expect(collector.shouldKeepKey('pages.0.nav')).toBe(true)
      expect(collector.shouldKeepKey('pages.0.nav.home.title')).toBe(true)
      expect(collector.shouldKeepKey('pages.0.navigation')).toBe(false)
      expect(collector.shouldKeepKey('pages.0')).toBe(false)
    })
  })

  describe('addPattern', () => {
    const keep = (parts: (string | undefined)[], isKey?: boolean) => {
      const collector = createUsedKeysCollector({})
      collector.addPattern(parts, isKey)
      const keys = ['status.on', 'status.list.on', 'status.list.off', 'page.status', 'status', 's+']
      return keys.filter(key => collector.shouldKeepKey(key))
    }

    test('keeps the keys that match', () => {
      const all = ['status.on', 'status.list.on', 'status.list.off', 'status']
      expect(keep(['status.', undefined])).toEqual(all)
      expect(keep(['status.', undefined, '.on'])).toEqual(['status.list.on', 'status'])
      expect(keep(['status.', undefined, undefined, 'f'])).toEqual(['status.list.off'])
    })

    test('keeps the keys below it, whatever comes after it', () => {
      const collector = createUsedKeysCollector({})
      collector.addPattern(['pages.', undefined, '.list'])
      // an array, which has no keys below it
      collector.addPattern(['pages.', undefined, '.list[0]'])
      expect(collector.shouldKeepKey('pages.a.list')).toBe(true)
      expect(collector.shouldKeepKey('pages.a.list.title')).toBe(true)
      expect(collector.shouldKeepKey('pages.a.listing')).toBe(false)
      expect(collector.shouldKeepKey('pages.list')).toBe(false)
    })

    test('takes the texts in their order', () => {
      const collector = createUsedKeysCollector({})
      collector.addPattern(['a-', undefined, '-b-', undefined, '-c'])
      expect(collector.shouldKeepKey('a-x-b-x-c')).toBe(true)
      expect(collector.shouldKeepKey('a-x-c-x-b')).toBe(false)
      expect(collector.shouldKeepKey('a-x-b-c')).toBe(false)
    })

    test('is fast with many parts that are not known', () => {
      const collector = createUsedKeysCollector({})
      const parts = Array.from({ length: 20 }, () => [undefined, '-']).flat()
      collector.addPattern(['a-', ...parts, 'b'])
      expect(collector.shouldKeepKey(`a-${'x-'.repeat(200)}c`)).toBe(false)
    })

    test('only takes one without a start if it is a key', () => {
      expect(keep([undefined, '.status'])).toEqual([])
      expect(keep([undefined, '.status'], true)).toEqual(['page.status'])
      expect(keep([undefined], true)).toEqual([])
      expect(keep([undefined, '.', undefined], true)).toEqual([])
      expect(keep(['s', undefined])).toEqual([])
      expect(keep(['s', undefined], true)).toContain('status.on')
    })

    test('takes brackets as they are, and as the name or the index of a key', () => {
      const collector = createUsedKeysCollector({})
      collector.addPattern(['Delete [', undefined, ']?'])
      collector.addPattern(['lists[', undefined, ']'])
      expect(collector.shouldKeepKey('Delete [name]?')).toBe(true)
      expect(collector.shouldKeepKey('lists')).toBe(true)
      expect(collector.shouldKeepKey('lists.a')).toBe(true)
      expect(collector.shouldKeepKey('listsize')).toBe(false)
    })

    test('takes special characters as they are', () => {
      expect(keep(['s+', undefined])).toEqual(['s+'])
      expect(keep(['.*', undefined])).toEqual([])
      expect(keep(['status.', undefined, '.o.'])).toEqual(['status'])
      const collector = createUsedKeysCollector({ safelist: ['$app.**', 'Sure?', 'Hello ('] })
      expect(collector.shouldKeepKey('$app.close.title')).toBe(true)
      expect(collector.shouldKeepKey('Sure?')).toBe(true)
      expect(collector.shouldKeepKey('Hello (')).toBe(true)
      expect(collector.shouldKeepKey('Sur')).toBe(false)
    })
  })

  describe('dynamicKeyStrategy', () => {
    test('keep-all: keeps all keys when dynamic detected', () => {
      const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'keep-all' })
      collector.addKey('hello')
      collector.markDynamic('src/page.vue')
      expect(collector.shouldKeepKey('anything')).toBe(true)
      expect(collector.shouldKeepKey('random.key')).toBe(true)
    })

    test('keep-all: normal filtering when no dynamic keys', () => {
      const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'keep-all' })
      collector.addKey('hello')
      // no markDynamic() called
      expect(collector.shouldKeepKey('hello')).toBe(true)
      expect(collector.shouldKeepKey('unused')).toBe(false)
    })

    test('ignore: continues filtering despite dynamic keys', () => {
      const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'ignore' })
      collector.addKey('hello')
      collector.markDynamic('src/page.vue')
      expect(collector.shouldKeepKey('hello')).toBe(true)
      expect(collector.shouldKeepKey('anything')).toBe(false)
    })
  })

  describe('safelist', () => {
    test('keeps keys matching single-level wildcard', () => {
      const collector = createUsedKeysCollector({
        dynamicKeyStrategy: 'keep-all',
        safelist: ['errors.*']
      })
      expect(collector.shouldKeepKey('errors.notFound')).toBe(true)
      expect(collector.shouldKeepKey('errors.timeout')).toBe(true)
      expect(collector.shouldKeepKey('errors.nested.deep')).toBe(false)
      expect(collector.shouldKeepKey('random.key')).toBe(false)
    })

    test('keeps keys matching double-level wildcard', () => {
      const collector = createUsedKeysCollector({
        dynamicKeyStrategy: 'keep-all',
        safelist: ['validation.**']
      })
      expect(collector.shouldKeepKey('validation.email')).toBe(true)
      expect(collector.shouldKeepKey('validation.email.required')).toBe(true)
      expect(collector.shouldKeepKey('random.key')).toBe(false)
    })

    test('keeps an array if its items match', () => {
      const collector = createUsedKeysCollector({ safelist: ['faq.items.*'] })
      expect(collector.shouldKeepKey('faq.items')).toBe(true)
      expect(collector.shouldKeepKey('faq.title')).toBe(false)
    })

    test('keeps keys matching exact pattern', () => {
      const collector = createUsedKeysCollector({
        dynamicKeyStrategy: 'keep-all',
        safelist: ['specific.key']
      })
      expect(collector.shouldKeepKey('specific.key')).toBe(true)
      expect(collector.shouldKeepKey('specific.other')).toBe(false)
    })
  })

  describe('createFilter', () => {
    const messages = { title: 'Title', list: { empty: 'Empty', full: 'Full' }, unused: 'Unused' }

    type Collector = ReturnType<typeof createUsedKeysCollector>

    /** Creates a collector with the keys of `t()` */
    function createCollector(keys: string[], safelist?: string[]): Collector {
      const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'ignore', safelist })
      for (const key of keys) collector.addKey(key, true)
      // a name that the paths of all files have does not tell what a file is for
      collector.addLocaleFile('messages.json')
      return collector
    }

    /** Gets the paths of the messages that the filter keeps, or `all` */
    function getKept(collector: Collector, file: string, resource: object = messages) {
      collector.addLocaleFile(file)
      const filter = collector.createFilter(file, resource)
      const getPaths = (value: object, parent = ''): string[] =>
        Object.entries(value).flatMap(([key, child]) =>
          // an array is one message
          typeof child === 'string' || Array.isArray(child)
            ? parent + key
            : getPaths(child, `${parent}${key}.`)
        )
      const paths = getPaths(resource)
      const kept = paths.filter(filter)
      return kept.length === paths.length ? 'all' : kept
    }

    describe('with the keys of single messages', () => {
      test('takes the paths of the messages as keys', () => {
        const collector = createCollector(['title', 'list.empty', 'other.key'])
        // the first name of a message is not a locale
        const all = { ...messages, page: { full: 'Full' } }
        expect(getKept(collector, 'src/locales/en.json', all)).toEqual(['title', 'list.empty'])
        expect([...collector.unknownFiles]).toEqual([])
      })

      test('keeps the messages with a key in use, whatever is before it', () => {
        const collector = createCollector(['user.title', 'pages.user.list.empty'])
        // a selector has nothing before the name
        collector.addKey('.unused')
        expect(getKept(collector, 'locales/en/user.json')).toEqual(['title', 'list.empty'])
        // also if the path of the file does not have `user`
        const all = { ...messages, user: { title: 'Title', unused: 'Unused' } }
        const kept = ['title', 'list.empty', 'user.title']
        expect(getKept(collector, 'locales/en/texts.json', all)).toEqual(kept)
        expect([...collector.unknownFiles]).toEqual([])
      })

      test('takes the messages of all locales', () => {
        const all = { en: messages, ja: { title: 'タイトル', unused: '未使用' } }
        const kept = ['en.title', 'en.list.empty', 'ja.title']
        const keys = ['title', 'list.empty']
        expect(getKept(createCollector(keys), 'locales.json', all)).toEqual(kept)
        // these are the keys of the names of the locales
        const names = createCollector([...keys, 'locales.en', 'locales.ja'])
        expect(getKept(names, 'src/locales/all.json', all)).toEqual(kept)
        const collector = createCollector(keys.map(key => `user.${key}`))
        expect(getKept(collector, 'locales/user.json', all)).toEqual(kept)
        // one locale, and the app has another name for it
        expect(getKept(collector, 'locales/user.json', { english: messages })).toEqual([
          'english.title',
          'english.list.empty'
        ])
      })

      test('does not take a group for a locale if the file has other messages', () => {
        const collector = createCollector(['page.title', 'page.ui.empty'])
        const all = { ui: { title: 'Title', empty: 'Empty' }, title: 'Title', unused: 'Unused' }
        expect(getKept(collector, 'locales/page.json', all)).toEqual(['ui.empty', 'title'])
      })

      test('does not take the key of a message for the name of a group', () => {
        const collector = createCollector(['locales.en', 'user.title', 'locales.user'])
        const resource = { ...messages, locales: { en: 'English', ja: '日本語' } }
        expect(getKept(collector, 'src/locales/en.json', resource)).toEqual(['title', 'locales.en'])
        expect(getKept(collector, 'src/locales/en/user.json')).toEqual(['title'])
      })

      test('is fast with long strings', () => {
        const collector = createCollector(['title'])
        for (const text of ['0.5 ', '0.5.']) collector.addKey(`${text.repeat(50_000)}0`)
        // the paths of icons
        for (let i = 0; i < 1000; i++) collector.addKey(`M${i} 2${'l.5.25.75'.repeat(100)}`)
        expect(getKept(collector, 'locales/en.json')).toEqual(['title'])
      })
    })

    describe('with keys that stand for more than one message', () => {
      const all = { en: messages, ja: messages }

      test.each([
        ['locales/en/user.json', 'user'],
        ['locales/en/user.yaml', 'user'],
        ['user/locales/en.json', 'user'],
        ['src/locales/user.i18n.json', 'user'],
        ['..\\packages\\User\\en.json', 'user'],
        ['locales/en/admin/user.json', 'admin.user'],
        ['admin/locales/en/user.json', 'admin.user'],
        ['admin/locales/en/user.json', 'admin'],
        ['locales/en/admin/user.json', 'adminUser'],
        ['locales/en/admin-user.json', 'admin.user'],
        ['locales/en/user-profile.json', 'userProfile'],
        ['locales/en/userProfile.json', 'user_profile'],
        ['locales/en/vuetify.json', '$vuetify']
      ])('takes the names from the path of the file: %s for `%s`', (file, namespace) => {
        // other names in the path
        const others = ['locales', 'packages'].map(name => `${name}.list.empty`)
        const collector = createCollector(['other.title', ...others])
        collector.addTree(namespace)
        expect(getKept(collector, file)).toBe('all')
        expect(getKept(collector, file, all)).toBe('all')
        expect([...collector.unknownFiles]).toEqual([])
        expect(getKept(collector, 'locales/en/other.json')).toEqual(['title', 'list.empty'])
      })

      test('takes the last name if the file is not for another key', () => {
        const collector = createCollector(['other.title'])
        collector.addTree('pages.user')
        expect(getKept(collector, 'locales/en/user.json')).toBe('all')
        expect(getKept(collector, 'locales/en/pages/user.json')).toBe('all')
        expect([...collector.unknownFiles]).toEqual([])
        collector.addKey('user.list.empty', true)
        const list = { empty: 'Empty', full: 'Full' }
        expect(getKept(collector, 'locales/en/user.json', { list })).toEqual(['list.empty'])
        expect(getKept(collector, 'locales/en/pages/user.json', { list })).toBe('all')
      })

      test('takes the last name if more keys in use are for it', () => {
        const collector = createCollector(['user.list.empty', 'pages.user.title'])
        collector.addTree('pages')
        expect(getKept(collector, 'locales/en/user.json')).toEqual(['title', 'list.empty'])
        collector.addKey('pages.user.list.full', true)
        expect(getKept(collector, 'locales/en/user.json')).toBe('all')
      })

      test('takes arrays as messages', () => {
        const collector = createCollector(['days.title'])
        collector.addTree('days')
        const resource = { en: ['Monday', 'Tuesday'], ja: ['月曜日', '火曜日'] }
        expect(getKept(collector, 'locales/days.json', resource)).toBe('all')
      })

      test('takes the names of strings that are not a key for sure', () => {
        const collector = createCollector(['products.title', 'other.title'])
        // const key = `products.${id}.${name}`
        collector.addPattern(['products.', undefined, '.', undefined])
        const resource = { title: 'Title', text: 'Text' }
        expect(getKept(collector, 'locales/en/products/apple.json', resource)).toBe('all')
        expect(getKept(collector, 'locales/en/other.json', resource)).toEqual(['title'])
      })

      test('takes the names that are known', () => {
        const collector = createCollector(['home.title'])
        // t(`pages.${page}.form.${name}`)
        collector.addPattern(['pages.', undefined, '.form.', undefined], true)
        expect(getKept(collector, 'src/pages/home/locales/en/form.json')).toBe('all')
        expect(getKept(collector, 'src/pages/home/locales/en/list.json')).toEqual(['title'])
      })

      const errors = { http_404: '404', http_500: '500', network: 'Network' }
      const kept = ['http_404', 'http_500']

      test.each<[string, string[] | 'all', (collector: Collector) => void]>([
        ['t(`app.errors.http_${code}`)', kept, c => c.addPattern(['app.errors.http_', undefined])],
        ['t(`app.errors.${code}`)', 'all', c => c.addPattern(['app.errors.', undefined])],
        ["t('app.errors.' + code)", 'all', c => c.addKey('app.errors.')],
        ["const errors = 'app.errors'", 'all', c => c.addKey('app.errors')],
        ["tm('app.errors')", 'all', c => c.addTree('app.errors')],
        ["tm('app')", 'all', c => c.addTree('app')]
      ])('takes the messages of `%s`', (_, expected, add) => {
        const collector = createCollector(['other.key'])
        add(collector)
        expect(getKept(collector, 'locales/app/errors.json', errors)).toEqual(expected)
        expect(getKept(collector, 'locales/app/errors.json', { en: errors })).toEqual(
          expected === 'all' ? 'all' : expected.map(path => `en.${path}`)
        )
        expect([...collector.unknownFiles]).toEqual([])
      })

      test('takes a string that is not a key for sure only with all names', () => {
        const collector = createCollector(['title', 'list.empty'])
        for (const key of ['user', 'app.user', 'app.user.']) collector.addKey(key)
        // `user${id}`
        collector.addPattern(['user', undefined])
        expect(getKept(collector, 'locales/en/user.json')).toEqual(['title', 'list.empty'])
        expect(getKept(collector, 'app/locales/en/user.json')).toBe('all')
      })

      test('takes each string for the name if it can be the key of `tm()`', () => {
        const collector = createCollector(['other.title', 'footer'])
        collector.addKey('menu')
        const files = ['locales/en/menu.json', 'locales/en/footer.json']
        for (const file of files) expect(getKept(collector, file, errors)).toBe('all')
        expect([...collector.unknownFiles]).toEqual(files)
        collector.unknownFiles.clear()
        // `['menu', 'footer'].map(name => tm(name))`
        collector.addTree(undefined)
        for (const file of files) expect(getKept(collector, file, errors)).toBe('all')
        expect([...collector.unknownFiles]).toEqual([])
      })

      test('does not take the name of a locale if the file is for something else', () => {
        const collector = createCollector(['list.empty', 'list.full', 'user.title'])
        // `createI18n({ locale: 'en' })`, and `tm(name)`
        for (const word of ['en', 'pt-BR']) collector.addKey(word)
        collector.addTree(undefined)
        const names = { short: 'Short', long: 'Long' }
        for (const locale of ['en', 'pt-BR']) {
          const expected = ['title', 'list.empty', 'list.full']
          expect(getKept(collector, `src/locales/${locale}.json`)).toEqual(expected)
          const resource = { title: 'Title', unused: 'Unused' }
          expect(getKept(collector, `src/user/locales/${locale}.json`, resource)).toEqual(['title'])
          // the messages of this one can be those of `tm('en')`
          expect(getKept(collector, `src/names/${locale}.json`, names)).toBe('all')
        }
        // these can be names, too
        collector.addKey('faq')
        collector.addKey('ui')
        // const key = `ui.${name}`
        collector.addPattern(['ui.', undefined])
        for (const name of ['faq', 'ui']) {
          const resource = { title: 'Title', unused: 'Unused' }
          expect(getKept(collector, `src/user/locales/en/${name}.json`, resource)).toBe('all')
        }
        collector.addTree('en')
        expect(getKept(collector, 'src/locales/en.json')).toBe('all')
      })

      test('does not take a word for the name of a file if all files have it in their paths', () => {
        const collector = createUsedKeysCollector({})
        for (const key of ['list.empty', 'list.full', 'locales.title']) collector.addKey(key, true)
        for (const word of ['frontend', 'ui']) collector.addKey(word)
        // tm(name)
        collector.addTree(undefined)
        collector.addLocaleFile('frontend/locales/en.json')
        const resource = { title: 'Title', short: 'Short' }
        // `locales.title` does not tell that this file is not for `ui`
        expect(getKept(collector, 'frontend/locales/en/ui.json', resource)).toBe('all')
        const expected = ['title', 'list.empty', 'list.full']
        expect(getKept(collector, 'frontend/locales/en.json')).toEqual(expected)
      })

      const list = ['list.empty', 'list.full']
      test.each<[string, string[], (collector: Collector) => void]>([
        ["tm('home.list')", list, c => c.addTree('home.list')],
        ['t(`home.list.${name}`)', list, c => c.addPattern(['home.list.', undefined], true)],
        [
          't(`${page}.list.${name}`)',
          list,
          c => c.addPattern([undefined, '.list.', undefined], true)
        ],
        [
          't(`pages.${page}.unused`)',
          ['unused'],
          c => c.addPattern(['pages.', undefined, '.unused'], true)
        ],
        [
          't(`home.list.f${name}`)',
          ['list.full'],
          c => c.addPattern(['home.list.f', undefined], true)
        ],
        [
          't(`home.list.${name}.text`)',
          [],
          c => c.addPattern(['home.list.', undefined, '.text'], true)
        ],
        // strings that are not a key for sure
        ['const key = `home.list.${name}`', list, c => c.addPattern(['home.list.', undefined])],
        ["const key = 'home.list.' + name", list, c => c.addKey('home.list.')],
        [
          'const key = `page${page}.unused`',
          ['unused'],
          c => c.addPattern(['page', undefined, '.unused'])
        ],
        [
          'const key = `pages.${page}.unused`',
          ['unused'],
          c => c.addPattern(['pages.', undefined, '.unused'])
        ]
      ])('takes what is after the name in `%s` from any file', (_, expected, add) => {
        const collector = createCollector(['home.title', 'about.title'])
        add(collector)
        for (const file of ['locales/en/home.json', 'about/locales/en/texts.json']) {
          expect(getKept(collector, file)).toEqual(['title', ...expected])
          expect(getKept(collector, file, all)).toEqual(
            ['en', 'ja'].flatMap(locale => ['title', ...expected].map(path => `${locale}.${path}`))
          )
        }
      })

      test('takes a message of a group that is not known from the files for the name before it', () => {
        const collector = createCollector(['home.title', 'about.title'])
        // t(`home.${name}.empty`)
        collector.addPattern(['home.', undefined, '.empty'], true)
        expect(getKept(collector, 'locales/en/home.json')).toEqual(['title', 'list.empty'])
        expect(getKept(collector, 'locales/en/about.json')).toEqual(['title'])
      })

      test.each([
        ['errors.http_*', 'locales/errors.json', kept],
        ['app.errors.http_*', 'locales/errors.json', kept],
        ['app.errors.*', 'locales/errors.json', 'all'],
        ['home.errors.network', 'locales/app/texts.json', ['network']],
        ['home.*.network', 'locales/app/texts.json', ['network']]
      ])('takes the ones in `safelist`: %s in %s', (pattern, file, expected) => {
        const collector = createCollector(['app.title'], [pattern])
        expect(getKept(collector, file, { title: 'Title', ...errors })).toEqual(
          expected === 'all' ? 'all' : ['title', ...expected]
        )
        const resource = { title: 'Title', list: { full: 'Full' }, unused: 'Unused' }
        const other = createCollector(['app.title'], ['home.list.*'])
        expect(getKept(other, 'locales/app/texts.json', resource)).toEqual(['title', 'list.full'])
      })

      test('takes a key in `safelist` for a single message', () => {
        const locales = { en: 'English', ja: '日本語', fr: 'Français' }
        const collector = createCollector(['list.empty'], ['en', 'ja'])
        const resource = { en: { ...messages, ...locales }, ja: { ...messages, ...locales } }
        expect(getKept(collector, 'locales/all.json', resource)).toEqual(
          ['en', 'ja'].flatMap(name => [`${name}.list.empty`, `${name}.en`, `${name}.ja`])
        )
        const languages = createCollector(['home.title'], ['languages.en'])
        expect(getKept(languages, 'locales/en/languages.json', locales)).toEqual(['en'])
      })

      test('does not take the name of a folder if the file has these messages itself', () => {
        const collector = createCollector(['title', 'list.empty'])
        collector.addPattern(['locales.', undefined], true)
        collector.addPattern(['locales.', undefined, '.', undefined], true)
        const locales = { en: 'English', ja: '日本語' }
        const resource = { ...messages, locales }
        const expected = ['title', 'list.empty', 'locales.en', 'locales.ja']
        expect(getKept(collector, 'src/locales/en.json', resource)).toEqual(expected)
        const names = ['en', 'pt-BR', 'zh_Hant_TW']
        const all = Object.fromEntries(names.map(name => [name, resource]))
        expect(getKept(collector, 'src/locales/all.json', all)).toEqual(
          names.flatMap(name => expected.map(path => `${name}.${path}`))
        )
        expect(getKept(collector, 'src/locales/en/locales.json', locales)).toBe('all')
      })

      test('does not take the name of the folder of all files if a file has its messages itself', () => {
        const collector = createUsedKeysCollector({})
        collector.addKey('title', true)
        collector.addTree('lang')
        const resource = { title: 'Title', lang: { en: 'English' }, unused: 'Unused' }
        for (const locale of ['en', 'ja']) collector.addLocaleFile(`src/lang/${locale}.json`)
        expect(getKept(collector, 'src/lang/en.json', resource)).toEqual(['title', 'lang.en'])
      })

      test('takes the name if the file has a group with this name for another key', () => {
        const collector = createCollector(['list.empty'])
        collector.addTree('user')
        expect(getKept(collector, 'locales/en/user.json')).toBe('all')
        const resource = { title: 'Title', user: { name: 'Name' } }
        expect(getKept(collector, 'locales/en/user.json', resource)).toBe('all')
      })

      test('does not take a group from any file if the file has these messages itself', () => {
        const collector = createCollector(['title', 'list.empty'], ['page.list.*'])
        const resource = { ...messages, page: { list: { full: 'Full' } } }
        expect(getKept(collector, 'src/locales/en.json', resource)).toEqual([
          'title',
          'list.empty',
          'page.list.full'
        ])
      })

      test('does not take groups with a short name only for locales', () => {
        const ui = { home: 'Home', about: 'About' }
        const resource = { ui, my: { title: 'Title', unused: 'Unused' } }
        for (const [file, start] of [
          ['locales/en/common.json', 'common.'],
          ['locales/en.json', '']
        ]) {
          const collector = createCollector([])
          collector.addPattern([`${start}ui.`, undefined], true)
          // `home` of these is not the one in `ui`
          collector.addPattern(['home.', undefined], true)
          expect(getKept(collector, file, resource)).toEqual(['ui.home', 'ui.about'])
        }
      })

      test('takes groups with a long name for locales, too', () => {
        const collector = createCollector(['profile.title'])
        // const key = `menu.${name}`
        collector.addPattern(['menu.', undefined])
        const resource = { menu: { open: 'Open' }, user: { title: 'Title', unused: 'Unused' } }
        expect(getKept(collector, 'locales/en/profile.json', resource)).toEqual([
          'menu.open',
          'user.title'
        ])
      })
    })

    describe('if it is not clear what the file is for', () => {
      test('keeps all messages', () => {
        const collector = createCollector(['home.title', 'about.title', 'json.title'])
        // the path of a file is not a key
        collector.addKey('./locales/')
        // the path does not have `home`
        expect(getKept(collector, 'locales/en/texts.json')).toBe('all')
        expect(getKept(collector, 'locales/all.json', { en: messages })).toBe('all')
        // no key in use is like one of the messages
        const formats = { short: { year: 'y' } }
        expect(getKept(collector, 'locales/en/formats.json', formats)).toBe('all')
        expect(getKept(collector, 'locales/en/home.json', formats)).toBe('all')
        expect([...collector.unknownFiles]).toEqual([
          'locales/en/texts.json',
          'locales/all.json',
          'locales/en/formats.json',
          'locales/en/home.json'
        ])
      })

      test('takes a single word only for a message if it is a key for sure', () => {
        const collector = createCollector(['other.key'])
        collector.addKey('title')
        expect(getKept(collector, 'locales/en/texts.json')).toBe('all')
        collector.addKey('title', true)
        // there is nothing after the dot
        collector.addKey('error.')
        collector.addLocaleFile('locales/en/error.json')
        expect(getKept(collector, 'locales/en/texts.json')).toEqual(['title'])
      })

      test('takes each string with a dot for a message', () => {
        const collector = createCollector(['other.key'])
        collector.addKey('list.empty')
        expect(getKept(collector, 'locales/en/texts.json')).toEqual(['list.empty'])
        collector.addKey('user.title')
        expect(getKept(collector, 'locales/en/user.json')).toEqual(['title', 'list.empty'])
      })

      // `texts.json` can have the messages of `about`
      test.each<[string, (collector: Collector) => void]>([
        ["tm('about')", c => c.addTree('about')],
        ["tm('about.page')", c => c.addTree('about.page')],
        ['t(`about.${name}`)', c => c.addPattern(['about.', undefined], true)],
        [
          't(`about.${name}.${part}`)',
          c => c.addPattern(['about.', undefined, '.', undefined], true)
        ],
        ['const key = `about.${name}`', c => c.addPattern(['about.', undefined])],
        ["t('about.' + name)", c => c.addKey('about.')]
      ])('keeps all messages if there is no file for `%s`', (_, add) => {
        const collector = createCollector(['title'])
        for (const key of ['list.empty', 'user.title']) collector.addKey(key)
        add(collector)
        const files = ['locales/en/texts.json', 'locales/en/user.json']
        for (const file of files) expect(getKept(collector, file)).toBe('all')
        expect([...collector.unknownFiles]).toEqual(files)
        // a key for sure
        collector.addKey('pages.user.title', true)
        expect(getKept(collector, 'locales/en/user.json')).toEqual(['title', 'list.empty'])
        collector.addLocaleFile('locales/en/about.json')
        expect(getKept(collector, 'locales/en/texts.json')).toEqual(['title', 'list.empty'])
      })

      test('does not need a file for other keys', () => {
        const collector = createCollector(['title'], ['about.title'])
        collector.addPattern(['about.http_', undefined], true)
        // `/api/v1.${name}`, a sentence, and one that is a key
        collector.addPattern(['/api/v1.', undefined])
        collector.addKey('It is done.')
        collector.addKey('Done.', true)
        expect(getKept(collector, 'locales/en/texts.json')).toEqual(['title'])
      })

      test('takes a name only if it is not in the paths of all files', () => {
        const collector = createUsedKeysCollector({})
        collector.addKey('locales.title', true)
        // `texts.json` can have the messages of `about`
        collector.addTree('about')
        collector.addLocaleFile('locales/en/user.json')
        expect(getKept(collector, 'locales/en/texts.json')).toBe('all')
        collector.addLocaleFile('messages.json')
        expect(getKept(collector, 'locales/en/texts.json')).toEqual(['title'])
        expect([...collector.unknownFiles]).toEqual(['locales/en/texts.json'])
      })

      test('takes the paths as keys only if this explains more keys in use than a name', () => {
        const collector = createCollector(['list.empty', 'page.list.empty'])
        collector.addTree('about')
        expect(getKept(collector, 'locales/en/texts.json')).toBe('all')
        collector.addKey('list.full', true)
        expect(getKept(collector, 'locales/en/texts.json')).toEqual(['list.empty', 'list.full'])
      })

      test('counts only what is a key for sure', () => {
        const collector = createCollector(['list.empty'])
        collector.addTree('about')
        // const key = `user.list.${name}`
        collector.addPattern(['user.list.', undefined])
        expect(getKept(collector, 'locales/en/texts.json')).toEqual(['list.empty', 'list.full'])
      })

      test('takes the name of a file if one of its groups is in use', () => {
        const collector = createCollector([])
        for (const key of ['about', 'user.list']) collector.addTree(key)
        expect(getKept(collector, 'locales/en/texts.json')).toBe('all')
        expect(getKept(collector, 'locales/en/user.json')).toEqual(['list.empty', 'list.full'])
      })
    })

    test('takes the keys that are added later', () => {
      const collector = createCollector(['user.title'])
      expect(getKept(collector, 'locales/en/user.json')).toEqual(['title'])
      collector.addKey('admin.unused', true)
      expect(getKept(collector, 'locales/en/user.json')).toEqual(['title', 'unused'])
    })

    test('keeps all messages with `keep-all` if there is a key that is not known', () => {
      const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'keep-all' })
      collector.addKey('user.title', true)
      collector.markDynamic('App.vue')
      expect(getKept(collector, 'locales/en/user.json')).toBe('all')
      expect(getKept(collector, 'locales/en/texts.json')).toBe('all')
      expect([...collector.unknownFiles]).toEqual([])
    })
  })

  describe('diagnostics', () => {
    test('tracks removed keys by file', () => {
      const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'keep-all' })
      collector.addKey('hello')
      collector.reportRemoved('en.json', 'unused')
      collector.reportRemoved('en.json', 'other')
      collector.reportRemoved('ja.json', 'another')
      const diag = collector.getDiagnostics()
      expect(diag.totalRemoved).toBe(3)
      expect(diag.byFile.get('en.json')).toEqual(['unused', 'other'])
      expect(diag.byFile.get('ja.json')).toEqual(['another'])
    })

    test('returns zero when nothing removed', () => {
      const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'keep-all' })
      const diag = collector.getDiagnostics()
      expect(diag.totalRemoved).toBe(0)
    })
  })
})
