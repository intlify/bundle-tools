import { createUsedKeysCollector } from '../src/core/collector'
import { analyzeFile } from '../src/core/key-analyzer'

function analyze(content: string, file: string, options?: Parameters<typeof analyzeFile>[3]) {
  const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'ignore' })
  analyzeFile(content, file, collector, options)
  const keeps = (...keys: string[]) => keys.filter(key => collector.shouldKeepKey(key))
  return { keeps, isDynamic: collector.dynamicFiles.has(file) }
}

const analyzeTemplate = (content: string, script = '') =>
  analyze(`${script}<template>${content}</template>`, 'src/page.vue')

describe('keys that are known', () => {
  test.each([
    `{{ $t('nav.home') }}`,
    `{{ $t("nav.home") }}`,
    '{{ $t(`nav.home`) }}',
    `{{ t('nav.home') }}`,
    `{{ $i18n.t('nav.home') }}`,
    `{{ $t(\n  'nav.home'\n) }}`,
    `{{ $t('nav.home', { n: 1 }) }}`,
    `{{ $tc('nav.home', 2) }}`,
    `{{ $te('nav.home') }}`,
    `{{ $t('nav["home"]') }}`,
    `<p :title="$t('nav.home')" />`,
    `<p :title='$t("nav.home")' />`,
    `<p v-bind="{ title: $t('nav.home') }" />`,
    `<p v-for="item in [$t('nav.home')]" />`,
    `<p v-for="{ label = $t('nav.home') } in items" />`,
    `<p @click="show($t('nav.home')); close()" />`,
    `<p v-t="'nav.home'" />`,
    `<p v-t='"nav.home"' />`,
    '<p v-t="`nav.home`" />',
    `<p v-t="{ path: 'nav.home' }" />`,
    `<p v-t='{ args: { user: {} }, path: "nav.home" }' />`,
    `<i18n-t keypath="nav.home" />`,
    `<i18n-t keypath="nav.home" v-bind="$attrs" />`,
    `<I18nT :keypath="'nav.home'" />`,
    `<Translation keypath="nav.home" />`,
    // with `delimiters: ['[[', ']]']`
    `<p>[[ $t('nav.home') ]]</p>`
  ])('template: %s', content => {
    const { keeps, isDynamic } = analyzeTemplate(content)
    expect(keeps('nav.home', 'nav.about')).toEqual(['nav.home'])
    expect(isDynamic).toBe(false)
  })

  test.each([
    `t('nav.home')`,
    't(`nav.home`)',
    `t('nav.' + 'home')`,
    `i18n.global.t("nav.home")`,
    `this.$t('nav.home')`,
    `i18n?.t?.('nav.home')`,
    `i18n['t']('nav.home')`,
    `i18n.global.t.call(i18n.global, 'nav.home')`,
    `i18n.global.t.apply(i18n.global, ['nav.home'])`,
    `tc('nav.home', 1)`,
    `te('nav.home')`,
    `h(I18nT, { keypath: 'nav.home' })`,
    `h('i18n-t', { ...props, keypath: 'nav.home' })`,
    `defineComponent({ template: '<p>{{ $t("nav.home") }}</p>' })`
  ])('script: %s', content => {
    const { keeps, isDynamic } = analyze(content, 'src/page.js')
    expect(keeps('nav.home', 'nav.about')).toEqual(['nav.home'])
    expect(isDynamic).toBe(false)
  })

  test.each([
    `const label = <string>t('nav.home' as string)`,
    `(t as any)('nav.home')`,
    `enum Key { Home = 'nav.home' }`,
    `@Component({ title: t('nav.home') }) class Page { accessor count = 0 }`
  ])('TypeScript: %s', content => {
    const { keeps, isDynamic } = analyze(content, 'src/page.ts')
    expect(keeps('nav.home', 'nav.about')).toEqual(['nav.home'])
    expect(isDynamic).toBe(false)
  })

  test.each([
    `<p title={t('nav.home')} />`,
    `<I18nT keypath="nav.home" {...props} />`,
    `<I18nT keypath={'nav.home'} />`
  ])('TSX: %s', content => {
    const { keeps, isDynamic } = analyze(`export default () => ${content}`, 'src/page.tsx')
    expect(keeps('nav.home', 'nav.about')).toEqual(['nav.home'])
    expect(isDynamic).toBe(false)
  })

  test('both sides of a condition', () => {
    const { keeps, isDynamic } = analyzeTemplate(
      `{{ $t(isOn ? 'on' : 'off') }} {{ $t(isNew && 'new') }}`
    )
    expect(keeps('on', 'off', 'new', 'other')).toEqual(['on', 'off', 'new'])
    expect(isDynamic).toBe(false)
  })

  test('both scripts and the template of a component', () => {
    const { keeps, isDynamic } = analyzeTemplate(
      `{{ $t('template') }}`,
      `<script>export const title = t => t('script')</script><script setup lang="ts">t('setup' as string)</script>`
    )
    expect(keeps('template', 'script', 'setup', 'other')).toEqual(['template', 'script', 'setup'])
    expect(isDynamic).toBe(false)
  })

  test('all messages below the key of `tm()`', () => {
    const keys = ['nav', 'nav.home', 'nav.sub.about', 'navigation', 'other']
    const used = ['nav', 'nav.home', 'nav.sub.about']
    expect(analyze(`tm('nav')`, 'src/page.js').keeps(...keys)).toEqual(used)
    expect(analyze(`tm(key ?? 'nav')`, 'src/page.js').keeps(...keys)).toEqual(used)
    expect(analyze(`(tm as any)('nav')`, 'src/page.ts').keeps(...keys)).toEqual(used)
    expect(analyzeTemplate(`<p v-for="item in $tm('nav')" />`).keeps(...keys)).toEqual(used)
  })

  test('all messages below the key of `tm()` that is put together', () => {
    const { keeps } = analyze('tm(`pages.${page}.nav`)', 'src/page.js')
    expect(keeps('pages.a.nav.home', 'pages.a.title')).toEqual(['pages.a.nav.home'])
  })

  test.each([
    `t('page.404.list[0].title')`,
    `t('page.404.list.0.title')`,
    't(`page.404.list[${i}].title`)',
    't(`page.${code}.list[${i + 1}]`)',
    `tm('page.404.list')`
  ])('an array: %s', content => {
    const { keeps } = analyze(content, 'src/page.js')
    expect(keeps('page.404.list', 'page.404.title')).toEqual(['page.404.list'])
  })
})

// By default, one of these keeps all messages
describe('keys that are only known when the app runs', () => {
  test.each([
    '{{ $t(key) }}',
    '{{ $t((key)) }}',
    '{{ $t(`status.${status}`) }}',
    `{{ $t('status.' + status) }}`,
    `{{ $t(isOn ? 'on' : key) }}`,
    `{{ $t({ a: 'on' }[key]) }}`,
    '{{ $tc(key) }}',
    '{{ $te(key) }}',
    '{{ $tm(key) }}',
    '<p :[$t(key)]="1" />',
    '<p v-t="key" />',
    '<p v-t="{ path: key }" />',
    '<i18n-t :keypath="key" />',
    '<i18n-t :keypath />',
    '<i18n-t v-bind="props" />',
    '<i18n-t v-bind="{ ...props }" />',
    // `import { I18nT as Text } from 'vue-i18n'`
    '<Text :keypath="key" />',
    '<component :is="I18nT" :keypath="key" />',
    '<p>[[ $t(key) ]]</p>'
  ])('template: %s', content => {
    expect(analyzeTemplate(content).isDynamic).toBe(true)
  })

  test.each([
    't(key)',
    't(...args)',
    't(`status.${status}`)',
    `t('status.' + status)`,
    `t(key ?? 'on')`,
    'i18n?.t?.(key)',
    `i18n['t'](key)`,
    'i18n.global.t.call(i18n.global, key)',
    'i18n.global.t.apply(i18n.global, [key])',
    'i18n.global.t.apply(i18n.global, args)',
    'i18n.global.t.bind(i18n.global)(key)',
    '(isGlobal ? i18n.global.t : translate)(key)',
    '(isGlobal ? translate : i18n.global.t)(key)',
    '(props.t ?? translate)(key)',
    '(props.translate ?? t)(key)',
    'keys.map(t)',
    'tm(key)',
    'h(I18nT, { keypath: key })',
    'h(I18nT, props)',
    `h('i18n-t', { ...props })`,
    `defineComponent({ template: '<p>{{ $t(key) }}</p>' })`,
    '<I18nT keypath={key} />',
    '<Text keypath={key} />',
    '<I18nT {...props} />'
  ])('script: %s', content => {
    expect(analyze(content, 'src/page.jsx').isDynamic).toBe(true)
  })

  test.each(['(t as any)(key)', 't!(key)', 't<string>(key)'])('TypeScript: %s', content => {
    expect(analyze(content, 'src/page.ts').isDynamic).toBe(true)
  })

  test('a template in another file', () => {
    expect(analyze('<template src="./page.html" />', 'src/page.vue').isDynamic).toBe(true)
  })
})

describe('calls without the key of a message', () => {
  test.each([
    '{{ $d(date) }} {{ d(date) }}',
    '{{ $n(price) }} {{ n(price) }}',
    '{{ count(items) }}',
    '<p @click="submit(form)" />',
    `<p>This is text (and so is this). It can't(!) be a call</p>`,
    '<my-list v-bind="props" />'
  ])('template: %s', content => {
    expect(analyzeTemplate(content).isDynamic).toBe(false)
  })

  test.each([
    `d(new Date(), 'short')`,
    `n(100, 'currency')`,
    'emit(name)',
    't()',
    'const { keypath } = props',
    'const list = <MyList {...props} />',
    `const example = 'Call t(key)'`
  ])('script: %s', content => {
    expect(analyze(content, 'src/page.js').isDynamic).toBe(false)
  })
})

// A key can reach `t()` through a variable. This matters with `dynamicKeyStrategy: 'ignore'`
describe('strings', () => {
  test.each([
    `const items = [{ label: 'nav.home' }]`,
    `const key = isOn ? 'nav.home' : undefined`,
    `const titles = { 'nav.home': 1 }`,
    '<my-link title-key="nav.home" />'
  ])('are keys: %s', content => {
    expect(analyze(content, 'src/page.jsx').keeps('nav.home', 'nav.about')).toEqual(['nav.home'])
  })

  test('are keys in the attributes of a template', () => {
    expect(analyzeTemplate('<my-link title-key="nav.home" />').keeps('nav.home')).toHaveLength(1)
  })

  test('are keys in a block such as `<route>`, but its calls are not looked at', () => {
    const { keeps, isDynamic } = analyze(
      '<route lang="yaml">\nmeta:\n  title: nav.home\n</route>\n<docs>Use `$t(key)`</docs>',
      'src/page.vue'
    )
    expect(keeps('nav.home', 'nav.about')).toEqual(['nav.home'])
    expect(isDynamic).toBe(false)
  })

  test('have keys in them', () => {
    const { keeps } = analyze(
      `const title = 'See nav.home, 菜单.首页 (1.5.2)', label = '$t:close', time = 'at: now'`,
      'src/page.js'
    )
    const keys = ['nav.home', '菜单.首页', 'close']
    expect(keeps(...keys, 'nav', '1.5.2', 'now', 'label')).toEqual(keys)
  })

  test('are the start of other keys if they have a dot', () => {
    const keys = ['nav.menu.home', 'nav.menus', 'page.title', 'page', 'other']
    const script = `const menu = 'nav.menu', page = 'page.'; t(page + name)`
    expect(analyze(script, 'src/page.js').keeps(...keys)).toEqual(['nav.menu.home', 'page.title'])
  })

  // it is often used for other things
  test('are no start of other keys if they are a single word, except for `tm()`', () => {
    const keys = ['nav', 'nav.home', 'navigation']
    expect(analyze(`const menu = 'nav'; t(menu)`, 'src/page.js').keeps(...keys)).toEqual(['nav'])
    expect(analyze(`const menu = 'nav'; tm(menu)`, 'src/page.js').keeps(...keys)).toEqual([
      'nav',
      'nav.home'
    ])
  })

  test.each(['<p>hello</p>', '<p v-for="hello of items" />', '<p>{{ hello }}</p>'])(
    'are no keys: %s',
    content => {
      expect(analyzeTemplate(content).keeps('hello')).toEqual([])
    }
  )

  test.each([
    { file: 'page.js', content: `t('title')`, isSure: true },
    { file: 'page.js', content: `const name = 'title'`, isSure: false },
    { file: 'page.vue', content: `<template>{{ $t('title') }}</template>`, isSure: true },
    { file: 'page.vue', content: `<template><p class="title" /></template>`, isSure: false },
    {
      file: 'page.vue',
      content: `<template lang="pug">\np {{ $t('title') }}\n</template>`,
      isSure: true
    },
    {
      file: 'page.vue',
      content: `<template lang="pug">\np(class="title")\n</template>`,
      isSure: false
    }
  ])('are keys for sure only in calls: $content', ({ file, content, isSure }) => {
    const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'ignore' })
    analyzeFile(content, file, collector)
    // without a key that is sure, the filter does not know what this file is for
    collector.createFilter('en.json', { title: 'Title' })
    expect(collector.unknownFiles.size).toBe(isSure ? 0 : 1)
  })

  test('are no keys in an `<i18n>` block', () => {
    const block = '<i18n>{ "en": { "nav.home": "nav.about" } }</i18n>'
    expect(analyze(block, 'src/page.vue').keeps('nav.home', 'nav.about')).toEqual([])
  })

  // Otherwise, a file with the type of all keys would keep all messages
  test.each([`type Key = 'nav.home'`, `interface Keys { key: 'nav.home' }`, `import 'nav.home'`])(
    'are no keys: %s',
    content => {
      expect(analyze(content, 'src/page.ts').keeps('nav.home')).toEqual([])
    }
  )
})

describe('strings that are put together', () => {
  const keys = ['status.on', 'status.list.on', 'page.status.title', 'statuses', 'other']

  test.each([
    ['const key = `status.${status}`', ['status.on', 'status.list.on']],
    [`const key = 'status.' + status`, ['status.on', 'status.list.on']],
    [`const key = 'status.' + list + '.on'`, ['status.list.on']],
    ['const key = `status.${list}.on`', ['status.list.on']],
    ["const key = `status.${'list.' + status}`", ['status.list.on']],
    // the first part can be empty
    [`const key = prefix + 'status.on'`, ['status.on']],
    // it could be any key, unless it is passed to `t()`
    ['const key = `${page}.title`', []],
    ['t(`${page}.status.title`)', ['page.status.title']],
    ['t(`${page}${title}`)', []],
    ['t(`${page}.${title}`)', []]
  ])('%s', (content, used) => {
    expect(analyze(content, 'src/page.js').keeps(...keys)).toEqual(used)
  })
})

describe('other names of the functions', () => {
  test.each([
    'const { t: translate } = useI18n()',
    'const { t: translate = fallback } = useI18n()',
    'const translate = i18n.global.t',
    'const translate = i18n.global.t.bind(i18n.global)',
    'let translate; translate = i18n.global.t',
    'const translate = props.t ?? i18n.global.t',
    'const show = (item, translate = i18n.global.t) => item',
    `import { t as translate } from './i18n'`,
    `import t from './i18n'; const translate = t`,
    'const t = useTranslate(); const translate = t',
    'const { t: first } = useI18n(); const translate = first'
  ])('%s', content => {
    expect(analyze(`${content}; translate(key)`, 'src/page.js').isDynamic).toBe(true)
    expect(analyze(`${content}; translate('key')`, 'src/page.js').isDynamic).toBe(false)
    const script = `<script setup>${content}</script>`
    expect(analyzeTemplate('{{ translate(key) }}', script).isDynamic).toBe(true)
  })

  test('of `tm()`', () => {
    const { keeps } = analyze(`const { tm: messages } = useI18n(); messages('nav')`, 'src/page.js')
    expect(keeps('nav.home')).toEqual(['nav.home'])
  })

  test('of `tm()` and `t()` in two functions', () => {
    const { keeps } = analyze(
      `function a({ tm: get }) { get('nav') } function b({ t: get }) { get('title') }`,
      'src/page.js'
    )
    expect(keeps('nav.home')).toEqual(['nav.home'])
  })

  test('of a parameter', () => {
    const content = '(t, key) => { const translate = t; return translate(key) }'
    expect(analyze(content, 'src/page.js').isDynamic).toBe(true)
  })

  test.each([
    'export const messages = i18n.global.tm',
    'export default { messages: i18n.global.tm }',
    'const messages = keys.map(tm)'
  ])('of `tm()`, whose key cannot be known: %s', content => {
    const { keeps } = analyze(`const keys = ['nav']; ${content}`, 'src/i18n.js')
    expect(keeps('nav.home')).toEqual(['nav.home'])
  })

  // their calls in the other file cannot be known
  test.each([
    'export const translate = i18n.global.t',
    'export const { t: translate } = i18n.global',
    'const { t } = i18n.global; export { t as translate }',
    `export { t as translate } from './i18n'`,
    `import t from './i18n'; export const i18n = { translate: t }`,
    'const { t } = i18n.global; export default t',
    'export const useTranslate = () => { const { t } = useI18n(); return { translate: t } }',
    'const { t } = useI18n(); provide(key, { translate: t })',
    'app.config.globalProperties.$translate = i18n.global.t',
    'export class Page { translate = i18n.global.t }'
  ])('that another file can use: %s', content => {
    expect(analyze(content, 'src/i18n.ts').isDynamic).toBe(true)
  })

  test.each([
    'export const { t } = i18n.global',
    'export const t = i18n.global.t',
    'const { t, tm } = i18n.global; export { t as $t, tm }',
    'app.config.globalProperties.$t = i18n.global.t',
    'export const useTranslate = () => { const { t } = useI18n(); return { t } }',
    `updateMessages(translation, messages); emit('translation', messages)`,
    'export const animation = { from: 0, to: start + end.t }',
    // `t` is another variable here
    'export const tasks = list.map(t => ({ id: t.id, task: t, first: t ?? null }))',
    'export function animate(t: number) { state.time = t }'
  ])('not in: %s', content => {
    expect(analyze(content, 'src/i18n.ts').isDynamic).toBe(false)
  })
})

describe('links between messages', () => {
  const allKeys = ['menu.home', 'two words', "Don't", 'menu', 'flags.true', 'other']
  function analyzeLocale(content: string, file = 'en.json') {
    const { keeps, isDynamic } = analyze(content, `locales/${file}`, { isLocale: true })
    return { keys: keeps(...allKeys), isDynamic }
  }

  test.each([
    ['{ "a": "See @:menu.home" }', ['menu.home']],
    ['{ "a": "@.lower:menu.home" }', ['menu.home']],
    [`{ "a": "@:{'two words'}" }`, ['two words']],
    [`{ "a": "one @:menu.home|two @:{'two words'}" }`, ['menu.home', 'two words']],
    ['{ "a": "(@:menu.home)" }', ['menu.home']],
    [`{ "a": ["@:menu['home']"] }`, ['menu.home']],
    [String.raw`{ "a": "@:menu[\"home\"]" }`, ['menu.home']],
    [`{ "a": "@:['menu'].home" }`, ['menu.home']],
    ['{ "a": "@:flags[true]" }', ['flags.true']],
    [String.raw`{ "a": "@:{ 'Don\\'t' }" }`, ["Don't"]],
    // the escapes are those of the file, and vue-i18n ignores the no-break space
    [String.raw`{ "a": "\u0040:menu\u002Ehome\u00a0{count}" }`, ['menu.home']],
    // the text of a message is no key
    ['{ "a": "other", "b": "mail@example.com", "c": "at @ other: now", "d": "@:" }', []]
  ])('JSON: %s', (content, keys) => {
    expect(analyzeLocale(content)).toEqual({ keys, isDynamic: false })
  })

  test.each([
    ['a: See @:menu.home\nb: other # @:{name}', ['menu.home']],
    ['{a: See @:menu.home,b: [See @:menu]}', ['menu.home', 'menu']],
    [`a: '@:{''two words''}'`, ['two words']],
    [`a: >-\n  See the @:{'two\n  words'}`, ['two words']],
    ['a: "See @:menu\\\n  .home"', ['menu.home']],
    ['a: "See @\\\n  :menu.home"', ['menu.home']],
    ['a: other', []]
  ])('YAML: %s', (content, keys) => {
    expect(analyzeLocale(content, 'en.yaml')).toEqual({ keys, isDynamic: false })
    expect(analyzeLocale(content, 'en.yml')).toEqual({ keys, isDynamic: false })
  })

  test.each([
    [`{ a: '@:{\\'two words\\'}' }`, ['two words']],
    ['{ a: `See @:menu.home ${name}` }', ['menu.home']],
    [`{ a: '@:menu' + '.home', b: 'other' }`, ['menu.home']],
    [`{ a: ({ linked }) => linked('menu.home') }`, ['menu.home']],
    [`{ a: ctx => ctx.linked(ctx.named('n') ? 'menu.home' : 'two words') }`, allKeys.slice(0, 2)]
  ])('JavaScript: %s', (content, keys) => {
    const locale = `export default ${content}`
    expect(analyzeLocale(locale, 'en.js')).toEqual({ keys, isDynamic: false })
    expect(analyzeLocale(`${locale}\nexport type Key = 'other'`, 'en.ts').keys).toEqual(keys)
    // a block can also be only the object
    for (const block of [locale, content]) {
      const { keeps } = analyze(`<i18n lang="ts">${block}</i18n>`, 'src/page.vue')
      expect(keeps(...allKeys)).toEqual(keys)
    }
  })

  test.each([
    ['en.json', '{ "a": "@:{key}" }'],
    ['en.json', '{ "a": "@.lower:{0}" }'],
    ['en.yaml', 'a: See @:{key}'],
    ['en.js', 'export default { a: `@:${key}` }'],
    ['en.js', `export default { a: '@:{' + key + '}' }`],
    ['en.js', `export default { a: ({ linked, named }) => linked(named('key')) }`]
  ])('only known when the app runs: %s with %s', (file, content) => {
    expect(analyzeLocale(content, file)).toEqual({ keys: [], isDynamic: true })
  })

  test.each(['`See @:${page}.home`', '({ linked, named }) => linked(`${named("page")}.home`)'])(
    'only known in part: %s',
    message => {
      const content = `export const messages = { a: ${message} }`
      const expected = { keys: ['menu.home'], isDynamic: true }
      expect(analyzeLocale(content, 'en.ts')).toEqual(expected)
      const { keeps, isDynamic } = analyze(content, 'src/i18n.ts')
      expect({ keys: keeps(...allKeys), isDynamic }).toEqual(expected)
    }
  )

  test('a file that cannot be parsed', () => {
    const { keys } = analyzeLocale(`export default = { a: 'See @:menu.home' }`, 'en.js')
    expect(keys).toEqual(['menu.home'])
  })

  test.each([
    `<i18n>{ "en": { "a": "other @:menu" } }</i18n>`,
    `<i18n global lang="yaml">\nen:\n  a: other @:menu\n</i18n>`,
    `<script>i18n.global.mergeLocaleMessage('en', { a: 'See @:menu' })</script>`,
    '<script>i18n.global.mergeLocaleMessage("en", { a: `See @:menu ${name}` })</script>'
  ])('in a component: %s', content => {
    expect(analyze(content, 'src/page.vue').keeps('menu', 'menu.home', 'other')).toEqual(['menu'])
  })

  test('in an `<i18n>` block without `lang`', () => {
    const content = '<i18n>\nen:\n  a: other @:menu\n</i18n>'
    const { keeps } = analyze(content, 'src/page.vue', { defaultSFCLang: 'yaml' })
    expect(keeps('menu', 'other')).toEqual(['menu'])
  })
})

describe('sources without an AST', () => {
  const analyzePug = (content: string) =>
    analyze(`<template lang="pug">\n${content}\n</template>`, 'src/page.vue')

  test.each([
    `p {{ $t('nav.home') }}`,
    `p(:title="$t('nav.home')")`,
    `p(:title='$t("nav.home")')`,
    `p(v-t="'nav.home'")`,
    'i18n-t(keypath="nav.home")',
    `i18n-t(:keypath="'nav.home'")`
  ])('Pug: %s', content => {
    const { keeps, isDynamic } = analyzePug(content)
    expect(keeps('nav.home', 'nav.about')).toEqual(['nav.home'])
    expect(isDynamic).toBe(false)
  })

  test.each([
    'p {{ $t(key) }}',
    'p {{ $t?.(key) }}',
    'p {{ $t<string>(key) }}',
    'p {{ $t(`status.${status}`) }}',
    `p {{ $t('status.' + status) }}`,
    `p(:title='$t(key)')`,
    'p(v-for="title in keys.map($t)")',
    'p {{ keys.map($i18n.t, x) }}',
    'p(v-t="key")',
    'i18n-t(:keypath="key")',
    'i18n-t(tag="p" v-bind="props")'
  ])('Pug, only known when the app runs: %s', content => {
    expect(analyzePug(content).isDynamic).toBe(true)
  })

  test.each(['p {{ keys.map(get) }} {{ keys.join($t) }}', 'my-list(v-bind="props")'])(
    'Pug, without the key of a message: %s',
    content => {
      expect(analyzePug(content).isDynamic).toBe(false)
    }
  )

  test('Pug: other names of the functions', () => {
    const script = '<script setup>const { t: $tr, tm: messages } = useI18n()</script>'
    const analyzePugWithNames = (content: string) =>
      analyze(`${script}\n<template lang="pug">\n${content}\n</template>`, 'src/page.vue')
    expect(analyzePugWithNames('p {{ $tr(key) }}').isDynamic).toBe(true)
    expect(analyzePugWithNames(`p {{ $tr('key') }}`).isDynamic).toBe(false)
    expect(analyzePugWithNames(`p {{ messages('nav') }}`).keeps('nav.home')).toHaveLength(1)
    expect(analyzePugWithNames('p {{ keys.map($tr) }}').isDynamic).toBe(true)
    const { keeps } = analyzePugWithNames(`p {{ ['nav'].map(messages) }}`)
    expect(keeps('nav.home')).toEqual(['nav.home'])
  })

  test('Pug: `tm()` and strings that are put together', () => {
    const { keeps } = analyzePug(
      "p(v-for='item in $tm(\"nav\")') {{ $t(`status.${status}`) }} {{ $t('page_' + page) }}"
    )
    const keys = ['nav.home', 'status.on', 'page_home', 'other']
    expect(keeps(...keys)).toEqual(['nav.home', 'status.on', 'page_home'])
  })

  test('a script that cannot be parsed', () => {
    const { keeps, isDynamic } = analyze(`const = t('nav.home'); t(key)`, 'src/page.js')
    expect(keeps('nav.home', 'nav.about')).toEqual(['nav.home'])
    expect(isDynamic).toBe(true)
  })

  test.each([
    ['src/menu.json', '[{ "title": "nav.home" }, { "title": "two words" }, { "title": "首页" }]'],
    ['src/menu.yaml', `titles: [首页, "two words", nav.home]`]
  ])('other formats, such as the file of a menu: %s', (file, content) => {
    const used = ['nav.home', 'two words', '首页']
    expect(analyze(content, file).keeps(...used, 'nav.about')).toEqual(used)
  })
})

// Some of these took many seconds, as the same text was looked at again and again
test('long strings and expressions', () => {
  const list = Array.from({ length: 30_000 }, (_, i) => `["k${i}",${i}]`)
  const path = '1.5.25 '.repeat(100_000)
  const hex = 'a1'.repeat(200_000)
  const sum = Array.from({ length: 200 }, (_, i) => `'a${i}.' + b${i}`).join(' + ')
  const { keeps } = analyze(
    `const list = JSON.parse('[${list.join()}]'), path = 'M${path}', hex = '${hex}', sum = ${sum}
    t(\`\${a}\${b}\${c}\${d}\${e}.title\`)`,
    'src/page.js'
  )
  const keys = Array.from({ length: 1000 }, (_, i) => `a.long.key.of.message.${i}.description.text`)
  expect(keeps(...keys)).toEqual([])
})
