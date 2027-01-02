export type SFCLangFormat = 'json' | 'json5' | 'yml' | 'yaml'
export type VueI18nModule = 'vue-i18n' | 'petite-vue-i18n'

export interface TreeShakingOptions {
  /**
   * Message key patterns to always keep (never tree-shake).
   * Supports glob-like patterns (e.g., `'errors.*'`, `'validation.**'`).
   */
  safelist?: string[]
  /**
   * Strategy when dynamic key usage (e.g., `t(variable)`) is detected.
   * - `'keep-all'`: Disable tree-shaking and keep all keys (safe default).
   * - `'ignore'`: Continue tree-shaking despite dynamic keys. Keys that are in the source files as a string are kept,
   *   and others need `safelist`.
   * @default 'keep-all'
   */
  dynamicKeyStrategy?: 'keep-all' | 'ignore'
  /**
   * Glob patterns for source files to scan for used message keys.
   * If they match no files, all keys are preserved.
   * Defaults to `${projectRoot}/src/**\/*.{vue,ts,js,tsx,jsx}` when not specified.
   */
  scanPatterns?: string[]
}

export interface PluginOptions {
  include?: string | string[]
  exclude?: string | string[]
  onlyLocales?: string | string[]
  allowDynamic?: boolean
  module?: VueI18nModule
  dropMessageCompiler?: boolean
  runtimeOnly?: boolean
  compositionOnly?: boolean
  ssr?: boolean
  fullInstall?: boolean
  forceStringify?: boolean
  defaultSFCLang?: SFCLangFormat
  globalSFCScope?: boolean
  strictMessage?: boolean
  escapeHtml?: boolean
  optimizeTranslationDirective?: boolean | string | string[]
  transformI18nBlock?: (src: string | Buffer) => string
  /**
   * Whether to update the locale messages on the page without a reload when a locale file changes on
   * the Vite dev server. This needs vue-i18n 11.6.0 or later.
   * @default false
   */
  hmr?: boolean
  /**
   * Enable message key tree-shaking to remove unused locale message keys.
   * Only effective in production builds.
   * @default false
   */
  treeShaking?: boolean | TreeShakingOptions
}
