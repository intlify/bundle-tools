import defu from 'defu'
import { isAbsolute, normalize, relative } from 'pathe'
import { escapePath } from 'tinyglobby'
import { toArray } from '../utils/misc'

import type { PluginOptions, SFCLangFormat } from '../types'

/**
 * Creates a path to the correct vue-i18n build used as alias (e.g. `vue-i18n/dist/vue-i18n.runtime.node.js`)
 */
const getVueI18nAliasPath = (opts: { runtimeOnly: boolean; ssr: boolean; module: string }) => {
  const filename = [
    opts.module,
    opts.runtimeOnly ? 'runtime' : '',
    !opts.ssr ? 'esm-bundler' : 'node',
    'js'
  ]
    .filter(Boolean)
    .join('.')

  return `${opts.module}/dist/${filename}`
}

/**
 * Normalizes a pattern of `include` or `exclude`. If the current folder has characters in its name that are special in a
 * pattern, such as `/app (1)`, an absolute pattern is made relative to it, as `createFilter()` and `tinyglobby` escape the
 * name of the current folder for those only
 */
function normalizePattern(item: string): string[] {
  const pattern = normalize(item)
  const cwd = normalize(process.cwd())
  if (!isAbsolute(pattern) || escapePath(cwd) === cwd) return [pattern]

  const path = relative(cwd, pattern)
  // `createFilter()` does not resolve a pattern that starts with `**`
  if (path.includes('*')) return [path.replace(/^\*\*/, './**')]

  // Without `*`, this can also be the path of a file, such as those that Nuxt i18n passes. As in other folders, match it as
  // it is, too. The characters are not escaped with `\`, as `createFilter()` reads it as a slash
  return [path, path.replace(/[()[\]{}?|+]/g, '[$&]')]
}

/**
 * Applies default values to user options and normalizes to narrowed type
 */
export function resolveOptions(options: PluginOptions) {
  const res = defu(options, {
    ssr: false,
    module: 'vue-i18n',
    escapeHtml: false,
    hmr: true,
    onlyLocales: [] as string[],
    fullInstall: true,
    runtimeOnly: true,
    strictMessage: true,
    allowDynamic: false,
    globalSFCScope: false,
    forceStringify: false,
    defaultSFCLang: 'json' as SFCLangFormat,
    dropMessageCompiler: false,
    transformI18nBlock: undefined
  })

  const include = res.include ? toArray(res.include).flatMap(normalizePattern) : undefined

  const _exclude = res.exclude ? toArray(res.exclude).flatMap(normalizePattern) : undefined

  const exclude = res.include ? _exclude : ['**/**']

  const onlyLocales = toArray(res.onlyLocales)

  const fullInstall = res.module !== 'vue-i18n' ? false : res.fullInstall

  const vueI18nAliasPath = getVueI18nAliasPath(res)

  return {
    ...res,
    include,
    exclude,
    fullInstall,
    onlyLocales,
    vueI18nAliasPath
  }
}

export type ResolvedOptions = ReturnType<typeof resolveOptions>
