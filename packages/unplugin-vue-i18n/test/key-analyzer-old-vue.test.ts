import { expect, test, vi } from 'vitest'
import { createUsedKeysCollector } from '../src/core/collector'
import { analyzeFile } from '../src/core/key-analyzer'

// Before version 3.4, Vue does not parse the expressions of a template
vi.mock('vue/compiler-sfc', async importOriginal => {
  const compiler = await importOriginal<typeof import('vue/compiler-sfc')>()
  const removeAst = (node: any) => {
    for (const [name, value] of Object.entries(node)) {
      if (value && typeof value === 'object') removeAst(value)
      if (name === 'ast' && node.content) delete node[name]
    }
  }
  return {
    ...compiler,
    parse: (...args: Parameters<typeof compiler.parse>) => {
      // without the cache of Vue, as this changes the result
      const result = compiler.parse(args[0], { ...args[1], filename: `${Math.random()}.vue` })
      removeAst(result.descriptor.template!.ast!.children)
      return result
    }
  }
})

test.each([
  [`{{ $t('nav.home') }}`, ['nav.home'], false],
  [`<p v-t="{ path: 'nav.home' }" />`, ['nav.home'], false],
  [`<p v-for="item in $tm('nav')" />`, ['nav.home', 'nav.about'], false],
  [`<p v-for="(item, i) of $tm('nav')" />`, ['nav.home', 'nav.about'], false],
  [`<p @click="show($t('nav.home')); close()" />`, ['nav.home'], false],
  ['{{ $t(key) }}', [], true],
  ['{{ translate(key) }}', [], true],
  ['<p @click="show(translate(key)); close()" />', [], true],
  ['<p v-for="item of translate(key)" />', [], true],
  ['<i18n-t :keypath="key" />', [], true],
  ['{{ $t(`nav.${name}`) }}', ['nav.home', 'nav.about'], true]
])('%s', (content, used, isDynamic) => {
  const collector = createUsedKeysCollector({ dynamicKeyStrategy: 'ignore' })
  const script = '<script setup>const { t: translate } = useI18n()</script>'
  analyzeFile(`${script}<template>${content}</template>`, 'src/page.vue', collector)
  expect(['nav.home', 'nav.about', 'other'].filter(key => collector.shouldKeepKey(key))).toEqual(
    used
  )
  expect(collector.dynamicFiles.size > 0).toBe(isDynamic)
})
