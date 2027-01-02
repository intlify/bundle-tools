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
