import { isArray, isBoolean, isString } from '@intlify/shared'
import { isAbsolute, normalize, relative } from 'pathe'
import { escapePath } from 'tinyglobby'

import type { PluginOptions, TreeShakingOptions } from '../types'
import type { TranslationDirectiveResolveIndetifier } from '../vue'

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

function normalizeGlobOption(val: string | string[] | undefined) {
  if (!val) return undefined
  return isString(val) ? normalizePattern(val) : val.flatMap(normalizePattern)
}

export function resolveOptions(options: PluginOptions) {
  const moduleType = (options.module || 'vue-i18n') as string

  // normalize for `options.onlyLocales`
  let onlyLocales: string[] = []
  if (options.onlyLocales) {
    onlyLocales = isArray(options.onlyLocales) ? options.onlyLocales : [options.onlyLocales]
  }

  const forceStringify = !!options.forceStringify
  const defaultSFCLang = isString(options.defaultSFCLang) ? options.defaultSFCLang : 'json'
  const globalSFCScope = !!options.globalSFCScope

  const runtimeOnly = isBoolean(options.runtimeOnly) ? options.runtimeOnly : true

  const dropMessageCompiler = !!options.dropMessageCompiler

  // prettier-ignore
  const compositionOnly = moduleType === 'vue-i18n'
    ? isBoolean(options.compositionOnly)
      ? options.compositionOnly
      : true
    : true

  // prettier-ignore
  const fullInstall = moduleType === 'vue-i18n'
    ? isBoolean(options.fullInstall)
      ? options.fullInstall
      : true
    : false

  const ssrBuild = !!options.ssr

  const allowDynamic = !!options.allowDynamic

  const strictMessage = isBoolean(options.strictMessage) ? options.strictMessage : true

  const escapeHtml = !!options.escapeHtml

  const hmr = !!options.hmr

  const optimizeTranslationDirective =
    isString(options.optimizeTranslationDirective) || isArray(options.optimizeTranslationDirective)
      ? options.optimizeTranslationDirective
      : !!options.optimizeTranslationDirective

  const translationIdentifiers = new Map<string, TranslationDirectiveResolveIndetifier>()

  const transformI18nBlock =
    typeof options.transformI18nBlock === 'function' ? options.transformI18nBlock : null

  const treeShaking: TreeShakingOptions | null = options.treeShaking
    ? typeof options.treeShaking === 'object'
      ? {
          safelist: options.treeShaking.safelist || [],
          dynamicKeyStrategy: options.treeShaking.dynamicKeyStrategy || 'keep-all',
          scanPatterns: options.treeShaking.scanPatterns
        }
      : { safelist: [], dynamicKeyStrategy: 'keep-all' }
    : null

  return {
    include: normalizeGlobOption(options.include || []),
    exclude: normalizeGlobOption(options.exclude),
    module: moduleType,
    onlyLocales,
    forceStringify,
    defaultSFCLang,
    globalSFCScope,
    runtimeOnly,
    dropMessageCompiler,
    compositionOnly,
    fullInstall,
    ssrBuild,
    allowDynamic,
    strictMessage,
    escapeHtml,
    hmr,
    optimizeTranslationDirective,
    translationIdentifiers,
    transformI18nBlock,
    treeShaking
  }
}

export type ResolvedOptions = ReturnType<typeof resolveOptions>
