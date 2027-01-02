import {
  generateJavaScript,
  generateJSON,
  generateTypescript,
  generateYAML
} from '@intlify/bundle-utils'
import { assign, generateCodeFrame, isEmptyObject, isNumber, isString } from '@intlify/shared'
import { createFilter } from '@rollup/pluginutils'
import createDebug from 'debug'
import { promises as fs } from 'node:fs'
import { dirname, normalize, parse as parsePath, relative, resolve } from 'pathe'
import { parse } from 'vue/compiler-sfc'
import {
  checkVuePlugin,
  error,
  getVitePlugin,
  raiseError,
  resolveNamespace,
  search,
  startsOutside,
  warn
} from '../utils'
import { getVueCompiler, parseVueRequest } from '../vue'
import {
  findLocales,
  genBundleCode,
  genImportsHmrCode,
  genResourceHmrCode,
  hasOtherExports,
  HMR_CLIENT_CODE,
  INTLIFY_HMR_IMPORT_ID,
  isBundledResource,
  isClient,
  RESOLVED_HMR_ID
} from './hmr'

import type { CodeGenOptions, CodeGenResult, DevEnv } from '@intlify/bundle-utils'
import type { RawSourceMap } from 'source-map-js'
import type {
  RollupPlugin,
  UnpluginBuildContext,
  UnpluginContextMeta,
  UnpluginOptions
} from 'unplugin'
import type { ResolvedOptions } from '../core/options'
import type { PluginOptions } from '../types'
import type { VueQuery } from '../vue'
import type { UsedKeys } from './collector'
import type { ViteHookContext } from './hmr'

const INTLIFY_BUNDLE_IMPORT_ID = '@intlify/unplugin-vue-i18n/messages'
// Vite's `server.fs.strict: 'extended'` refuses ids that contain `:`, unless they start with `\0`.
// Windows cannot open files with a NUL in their path (#595), but `load` always handles this id
const VIRTUAL_PREFIX = '\0'
export const RE_RESOURCE_FORMAT = /\.(json5?|ya?ml|[c|m]?[j|t]s)$/
// the `messages` bundle leaves out the JS / TS files
const RE_BUNDLED_FORMAT = /\.(?:json5?|ya?ml)$/
const RE_SFC_I18N_CUSTOM_BLOCK = /\?vue&type=i18n/
const RE_SFC_I18N_WEBPACK_CUSTOM_BLOCK = /blockType=i18n/

// the ids of the locale files and `<i18n>` blocks that the page has loaded, by the environment of the Vite dev server.
// All instances of the plugin in a server share them, also those without `hmr`, as their locale files can import each
// other
const loadedLocales = new WeakMap<object, Set<string>>()

function getLoadedLocales({ environment }: ViteHookContext): Set<string> {
  const locales = loadedLocales.get(environment!) ?? new Set()
  loadedLocales.set(environment!, locales)
  return locales
}

const debug = createDebug(resolveNamespace('resource'))

export function resourcePlugin(
  {
    onlyLocales,
    include,
    exclude,
    module,
    forceStringify,
    defaultSFCLang,
    globalSFCScope,
    runtimeOnly,
    dropMessageCompiler,
    compositionOnly,
    fullInstall,
    ssrBuild,
    strictMessage,
    allowDynamic,
    escapeHtml,
    hmr,
    transformI18nBlock
  }: ResolvedOptions,
  meta: UnpluginContextMeta,
  usedKeys?: UsedKeys
): UnpluginOptions {
  function resolveIncludeExclude() {
    const customBlockInclude =
      meta.framework === 'vite' ? RE_SFC_I18N_CUSTOM_BLOCK : RE_SFC_I18N_WEBPACK_CUSTOM_BLOCK
    return include
      ? [[...include, customBlockInclude], exclude]
      : [[RE_RESOURCE_FORMAT, customBlockInclude], exclude]
  }

  function resolveIncludeExcludeForLegacy() {
    const customBlockInclude =
      meta.framework === 'vite' ? RE_SFC_I18N_CUSTOM_BLOCK : RE_SFC_I18N_WEBPACK_CUSTOM_BLOCK
    // pass `exclude` through as the other path does; leaving it out let Vite 6 / 7 compile
    // excluded files anyway
    // prettier-ignore
    return include
      ? [[...include, customBlockInclude], exclude]
      : [undefined, ['**/**']]
  }

  let _filter: ReturnType<typeof createFilter> | null = null
  async function getFilter(): Promise<ReturnType<typeof createFilter>> {
    if (_filter != null) {
      return _filter
    }

    if (meta.framework == 'webpack') {
      debug('Using filter for webpack')
      _filter = createFilter(...resolveIncludeExclude())
    } else if (hasViteJsonPlugin) {
      debug('Using filter for rollup-vite')
      _filter = createFilter(...resolveIncludeExcludeForLegacy())
    } else {
      debug('Using filter for rolldown-vite')
      _filter = createFilter(...resolveIncludeExclude())
    }

    return _filter
  }

  /**
   * Gets which keys of the messages to keep, or `undefined` to keep all of them
   *
   * @param lang - The format of the messages. JS and TS keep all their keys
   * @param file - The file of the messages, if the app can put them anywhere. Otherwise, their paths are the keys
   */
  async function getUsedKeyFilter(
    context: UnpluginBuildContext,
    lang: string,
    file?: string
  ): Promise<CodeGenOptions['usedKeyFilter']> {
    if (!usedKeys?.scan || /^\.?[cm]?[jt]s$/.test(lang)) return
    // webpack does not know that the result depends on the source files, and would keep an old one in its cache
    const native = context.getNativeBuildContext?.()
    if (native?.framework === 'webpack') native.loaderContext?.cacheable(false)
    // webpack loads the locale files while the source files are still scanned
    const collector = await usedKeys.scan
    if (!collector) return
    if (!file) return keyPath => collector.shouldKeepKey(keyPath)

    let filter: ReturnType<typeof collector.createFilter> | undefined
    return (keyPath, messages) => {
      filter ??= collector.createFilter(file, messages)
      return filter(keyPath)
    }
  }

  const getVueI18nAliasPath = ({ ssr = false, runtimeOnly = false }) => {
    return `${module}/dist/${module}${runtimeOnly ? '.runtime' : ''}.${!ssr ? 'esm-bundler.js' /* '.mjs' */ : 'node.mjs'}`
  }

  let isProduction = false
  let sourceMap = false
  let hmrEnabled = false
  let bundledDev = false
  // whether the `messages` bundle that imports its files is from this instance of the plugin. If an app uses the plugin
  // twice, the other instance must not compile these files again
  let ownsBundle = false
  let hasViteJsonPlugin = false
  let warnedScriptResources = false
  const vueI18nAliasName = module
  debug(`vue-i18n alias name: ${vueI18nAliasName}`)

  // As in `<i18n>` blocks, the `messages` bundle leaves out the locales that are not in `onlyLocales`. The locale
  // of a file is its name
  const isBundledLocale = (path: string) =>
    !onlyLocales.length || onlyLocales.includes(parsePath(path).name)

  let vuePlugin: RollupPlugin | null = null
  // NOTE:
  // webpack cannot dynamically resolve vue compiler, so use the compiler statically with import syntax
  const getSfcParser = () => {
    return vuePlugin ? getVueCompiler(vuePlugin).parse : parse
  }

  /**
   * vite 8 (rolldown) ships `builtin:vite-json`, which reads `.json` / `.json5`
   * files as JSON. Our `enforce: 'pre'` transform compiles a locale resource to
   * JS and returns `moduleType: 'js'` (see `result()`), which tells rolldown the
   * module is JavaScript, so `builtin:vite-json` leaves it alone. JSON / JSON5
   * resources and SFC `lang.json` / `lang.json5` blocks therefore go through
   * `transform` like YAML / JS / TS, with no virtual ids.
   */

  /**
   * The code that `load` / `transform` returns.
   *
   * webpack takes `map` as the source map of the module, and an empty one without `sources`
   * breaks the source maps of the bundle. unplugin 3 merges it into the loader source map
   * whenever source maps are on, so return no `map` there.
   */
  function result(code: string) {
    if (meta.framework !== 'vite') {
      return { code }
    }
    return { moduleType: 'js' as const, code, map: { mappings: '' as const } }
  }

  return {
    name: resolveNamespace('resource'),

    /**
     * NOTE:
     *
     * For vite, If we have json (including SFC's custom block),
     * transform it first because it will be transformed into javascript code by `vite:json` plugin.
     *
     * For webpack, This plugin will handle with 'post', because vue-loader generate the request query.
     */
    enforce: meta.framework === 'vite' ? 'pre' : 'post',

    vite: {
      config() {
        const defineConfig = {
          define: {
            __VUE_I18N_LEGACY_API__: !compositionOnly,
            __VUE_I18N_FULL_INSTALL__: fullInstall,
            __INTLIFY_DROP_MESSAGE_COMPILER__: dropMessageCompiler,
            __VUE_I18N_PROD_DEVTOOLS__: false
          }
        }
        debug('define Config:', defineConfig)

        const aliasConfig = {
          resolve: {
            alias: {
              [vueI18nAliasName]: getVueI18nAliasPath({
                ssr: ssrBuild,
                runtimeOnly
              })
            }
          }
        }
        debug('alias Config:', aliasConfig)

        return assign(defineConfig, aliasConfig)
      },

      async configResolved(config) {
        vuePlugin = getVitePlugin(config, 'vite:vue')
        if (!checkVuePlugin(vuePlugin)) {
          return
        }

        isProduction = config.isProduction
        sourceMap = config.command === 'build' ? !!config.build.sourcemap : false
        // the hook of vue-i18n is only in development. Vitest sets `server.hmr: false`
        hmrEnabled =
          hmr && config.command === 'serve' && !isProduction && config.server.hmr !== false
        bundledDev = !!(config.experimental as { bundledDev?: boolean }).bundledDev
        debug(
          `configResolved: isProduction = ${isProduction}, sourceMap = ${sourceMap}, hmr = ${hmrEnabled}`
        )

        /**
         * NOTE(kazupon):
         * Override `vite:json` plugin transform to prevent it from processing
         * JSON files that unplugin-vue-i18n has already compiled.
         *
         * We detect the builder by checking whether `vite:json` exists in
         * `config.plugins` — rolldown-based Vite (v8+) uses
         * `builtin:vite-json` instead, so `getVitePlugin` returns null and
         * this block is naturally skipped. This is more reliable than
         * `import('vite').rolldownVersion` which can resolve to the wrong
         * copy in multi-vite setups (e.g. Nuxt 4 + UnoCSS).
         * ref: https://github.com/intlify/bundle-tools/issues/553
         */
        const jsonPlugin = getVitePlugin(config, 'vite:json')
        hasViteJsonPlugin = !!jsonPlugin
        if (jsonPlugin && jsonPlugin.transform) {
          const transform = jsonPlugin.transform
          const isObjectHook = typeof transform !== 'function' && 'handler' in transform
          const orgTransform = isObjectHook ? transform.handler : transform

          async function overrideJson(this: unknown, code: string, id: string) {
            const filter = await getFilter()
            if (!/\.json$/.test(id) || filter(id)) {
              return
            }

            /**
             * NOTE(kazupon):
             * `vite:json` plugin will be handled if the query generated from the result of parse SFC
             * with `vite:vue` plugin contains json as follows.
             * e.g src/components/HelloI18n.vue?vue&type=i18n&index=1&lang.json
             *
             * To avoid this, return the result that has already been processed (`enforce: 'pre'`) in the wrapped json plugin.
             */
            const { query } = parseVueRequest(id)
            if (query.vue) {
              return
            }

            debug('org json plugin')
            // @ts-expect-error
            return orgTransform.apply(this, [code, id])
          }

          if (isObjectHook) {
            transform.handler = overrideJson as typeof transform.handler
          } else {
            jsonPlugin.transform = overrideJson as typeof jsonPlugin.transform
          }
        }
      },

      // vite uses this instead of `handleHotUpdate`, but the bundled dev server does not call it. With `hmr`,
      // the `messages` bundle imports its files, so vite knows what to do when one of them changes
      hotUpdate: hmr
        ? {
            // after vite adds the modules whose `import.meta.glob` matches an added or removed file
            order: 'post',
            handler({ type, file, modules }) {
              const context = this as ViteHookContext
              const added = isClient(context)
                ? (findLocales(modules, getLoadedLocales(context)) as typeof modules)
                : []
              // if a file of the bundle is added or deleted, load the bundle again, which reloads the page
              if (
                type !== 'update' &&
                RE_BUNDLED_FORMAT.test(file) &&
                isBundledLocale(file) &&
                include &&
                createFilter(include, exclude)(file)
              ) {
                const bundle = this.environment.moduleGraph.getModuleById(
                  asVirtualId(INTLIFY_BUNDLE_IMPORT_ID, meta.framework)
                )
                if (bundle) added.push(bundle)
              }
              if (added.length > 0) return [...new Set([...modules, ...added])]
            }
          }
        : undefined,

      // In watch mode, Rollup (Vite 6 and 7) takes the result of a module whose code has not changed from its cache.
      // With `treeShaking`, the result also depends on the source files. For the other modules, give no answer, so
      // that Rollup asks the plugins after this one
      shouldTransformCachedModule({ id }) {
        // a module in the cache has been transformed before, so the filter is there
        return usedKeys?.scan && _filter?.(id) ? true : undefined
      },

      handleHotUpdate({ file, modules, server }) {
        // JSON resources are normal modules now (no virtual ids), so vite handles their HMR.
        // Only the `messages` bundle still needs a nudge: invalidate it when an included file changes.
        const key = normalize(file)
        if (!(include && createFilter(include, exclude)(key) && isBundledLocale(key))) return

        const affected = new Set(modules)
        const mod = server.moduleGraph.getModuleById(
          asVirtualId(INTLIFY_BUNDLE_IMPORT_ID, meta.framework)
        )
        if (mod) affected.add(mod)

        if (affected.size === modules.length) return
        return [...affected]
      }
    },

    webpack(compiler) {
      isProduction = compiler.options.mode !== 'development'
      sourceMap = !!compiler.options.devtool
      debug(`webpack: isProduction = ${isProduction}, sourceMap = ${sourceMap}`)

      compiler.options.resolve = normalizeConfigResolveAlias(
        compiler.options.resolve,
        meta.framework
      )
      ;(compiler.options.resolve!.alias as any)[vueI18nAliasName] = getVueI18nAliasPath({
        ssr: ssrBuild,
        runtimeOnly
      })
      debug(
        `set ${vueI18nAliasName}: ${getVueI18nAliasPath({
          ssr: ssrBuild,
          runtimeOnly
        })}`
      )

      compiler.options.plugins!.push(
        new compiler.webpack.DefinePlugin({
          __VUE_I18N_LEGACY_API__: JSON.stringify(!compositionOnly),
          __VUE_I18N_FULL_INSTALL__: JSON.stringify(fullInstall),
          __INTLIFY_DROP_MESSAGE_COMPILER__: JSON.stringify(dropMessageCompiler),
          __INTLIFY_PROD_DEVTOOLS__: 'false'
        })
      )
      debug(`set __VUE_I18N_LEGACY_API__ is '${!compositionOnly}'`)
      debug(`set __VUE_I18N_FULL_INSTALL__ is '${fullInstall}'`)

      /**
       * NOTE:
       * After i18n resources are transformed into javascript by transform, avoid further transforming by webpack.
       */
      const filter = createFilter(...resolveIncludeExclude())
      if (compiler.options.module) {
        compiler.options.module.rules.push({
          test: RE_RESOURCE_FORMAT,
          type: 'javascript/auto',
          include(resource: string) {
            debug('webpack resource include', resource)
            return filter(resource)
          }
        })
      }

      // TODO:
      //  HMR for webpack
    },

    resolveId: {
      async handler(id: string) {
        if (id === INTLIFY_BUNDLE_IMPORT_ID) {
          return asVirtualId(id, meta.framework)
        }
        if (id === INTLIFY_HMR_IMPORT_ID) {
          return RESOLVED_HMR_ID
        }
        // JSON / JSON5 resources keep their real ids on vite 8 now; `transform` compiles them and
        // returns `moduleType: 'js'` so `builtin:vite-json` does not re-read them (see `result()`).
      }
    },

    loadInclude(id: string) {
      return id === RESOLVED_HMR_ID || INTLIFY_BUNDLE_IMPORT_ID === getVirtualId(id, meta.framework)
    },

    load: {
      async handler(id: string) {
        debug('load', id)
        if (id === RESOLVED_HMR_ID) {
          return result(HMR_CLIENT_CODE)
        }
        if (INTLIFY_BUNDLE_IMPORT_ID === getVirtualId(id, meta.framework) && include) {
          const resourcePaths = (await findResources(include, exclude)).filter(isBundledLocale)
          // Say why the bundle is empty, for example because of a typo in `include`
          if (!resourcePaths.some(path => RE_RESOURCE_FORMAT.test(path))) {
            const names = onlyLocales.length ? '`include` and `onlyLocales`' : '`include`'
            warn(
              `\`${INTLIFY_BUNDLE_IMPORT_ID}\` is imported, but no locale resources match ${names}`
            )
          }
          // This bundle takes only JSON / YAML resources on v11, so JS / TS files under `include`
          // are left out of it. Say so once, rather than leaving them out without a word (#503)
          if (!warnedScriptResources) {
            const scripts = resourcePaths.filter(path => /\.[cm]?[jt]s$/.test(path)).sort()
            if (scripts.length > 0) {
              warnedScriptResources = true
              const listed = scripts.slice(0, 10).map(path => relative(process.cwd(), path))
              const more =
                scripts.length > listed.length ? `, and ${scripts.length - listed.length} more` : ''
              warn(
                `JS / TS files under \`include\` are not bundled into \`${INTLIFY_BUNDLE_IMPORT_ID}\` (v11 bundles JSON / YAML only): ${listed.join(', ')}${more}. Import them directly, or collect them with \`import.meta.glob\`.`
              )
            }
          }
          if (hmrEnabled) {
            // vite watches the modules that this bundle imports. Do not add their files here, as vite
            // would take them as other imports of the bundle, and reload the page
            const bundled = resourcePaths
              .filter(path => RE_BUNDLED_FORMAT.test(path))
              .map((path): [string, string] => [parsePath(path).name, path])
            const client = isClient(this as ViteHookContext)
            ownsBundle = true
            return result(`${MERGE_DEEP_CODE}\n\n${genBundleCode(bundled, client)}`)
          }
          // Watch the resources this bundle reads. It inlines them, so they are not modules: Vite
          // watches them only under its root, and webpack not at all, so without this an edit to
          // a resource outside the root (e.g. another package of a monorepo) never reaches the
          // bundle, and webpack never rebuilds it (#386)
          for (const path of resourcePaths) {
            if (/\.(?:json5?|ya?ml)$/.test(path)) {
              this.addWatchFile(path)
            }
          }
          const code = await generateBundleResources(resourcePaths, isProduction, {
            forceStringify,
            strictMessage,
            escapeHtml,
            // the bundle has only JSON and YAML files
            usedKeyFilter: await getUsedKeyFilter(this, 'json')
          })
          // TODO: support virtual import identifier
          // for virtual import identifier (@intlify/unplugin-vue-i18n/messages)
          return result(code)
        }
      }
    },

    // webpack puts the transform loader on every module this lets through. A loader in the chain
    // stops html-webpack-plugin from rendering its template, and turns binary assets into UTF-8
    // text, so let through only what `transform` handles (the same filter as the one in it)
    transformInclude(id: string) {
      if (meta.framework !== 'webpack') {
        return true
      }
      _filter ??= createFilter(...resolveIncludeExclude())
      return _filter(id)
    },

    transform: {
      async handler(code: string, id: string) {
        const filter = await getFilter()
        const isBundled = ownsBundle && isBundledResource(id)
        if (!filter(id) && !isBundled) {
          return
        }

        const { filename, query } = parseVueRequest(id)
        debug('transform', id, JSON.stringify(query), filename)

        const context = this as ViteHookContext
        const client = isClient(context)
        const isHmr = hmrEnabled && client

        let langInfo = defaultSFCLang
        let inSourceMap: RawSourceMap | undefined

        // Compile a resource only when the id itself ends in a resource extension. A `?raw` / `?url`
        // (or other query) import keeps its real suffix off the end, so it is left to vite — otherwise
        // the generator would try to parse the raw text / url as YAML/JSON (#505).
        if (isBundled || (!query.vue && RE_RESOURCE_FORMAT.test(id))) {
          langInfo = parsePath(filename).ext as Required<PluginOptions>['defaultSFCLang']

          const generate = getGenerator(langInfo)
          const parseOptions = getOptions(
            filename,
            isProduction,
            query as Record<string, unknown>,
            sourceMap,
            {
              inSourceMap,
              isGlobal: globalSFCScope,
              allowDynamic,
              strictMessage,
              escapeHtml,
              jit: true,
              onlyLocales,
              forceStringify,
              usedKeyFilter: await getUsedKeyFilter(this, langInfo, filename)
            }
          ) as CodeGenOptions
          debug('parseOptions', parseOptions)

          const { ast, code: generatedCode, map } = await generate(code, parseOptions)
          debug('generated code', generatedCode)
          debug('sourcemap', map, sourceMap)

          if (client) getLoadedLocales(context).add(id)

          let hmrCode = ''
          if (isHmr) {
            // the code of a JS / TS resource that exports a function (`allowDynamic`) ends in another way
            if (
              /\bexport default resource\s*$/.test(generatedCode) &&
              !(/\.?[cm]?[jt]s$/.test(langInfo) && hasOtherExports(ast))
            ) {
              hmrCode += genResourceHmrCode(context, id)
            }
            if (bundledDev) hmrCode += await genImportsHmrCode(context, id, langInfo, ast)
          }

          if (code === generatedCode && !hmrCode) return

          return result(generatedCode + hmrCode)
        } else {
          // for Vue SFC
          if (isCustomBlock(query)) {
            if (isString(query.lang)) {
              langInfo = (
                query.src ? (query.lang === 'i18n' ? defaultSFCLang : query.lang) : query.lang
              ) as Required<PluginOptions>['defaultSFCLang']
            } else if (defaultSFCLang) {
              langInfo = defaultSFCLang
            }
            debug('langInfo', langInfo)

            const generate = getGenerator(langInfo, generateYAML)

            // For SFC custom blocks, only apply tree-shaking filter for global scope
            const isGlobalBlock = globalSFCScope || !!query.global
            const parseOptions = getOptions(
              filename,
              isProduction,
              query as Record<string, unknown>,
              sourceMap,
              {
                inSourceMap,
                isGlobal: globalSFCScope,
                allowDynamic,
                jit: true,
                strictMessage,
                escapeHtml,
                onlyLocales,
                forceStringify,
                usedKeyFilter: isGlobalBlock ? await getUsedKeyFilter(this, langInfo) : undefined
              }
            ) as CodeGenOptions
            debug('parseOptions', parseOptions)

            let source = await getCode(
              code,
              filename,
              sourceMap,
              query,
              getSfcParser(),
              meta.framework
            )
            // On webpack, `getCode()` reads the file of the block itself. Say so, otherwise webpack
            // keeps the old messages in watch mode and in its persistent cache (#798)
            if (meta.framework === 'webpack') {
              this.addWatchFile(filename)
            }

            if (typeof transformI18nBlock === 'function') {
              const modifiedSource = transformI18nBlock(source)
              if (modifiedSource && typeof modifiedSource === 'string') {
                source = modifiedSource
              } else {
                warn('transformI18nBlock should return a string')
              }
            }

            const {
              ast,
              code: generatedCode,
              map
            } = /\.?[cm]?[jt]s$/.test(langInfo)
              ? await generateJsTsBlock(generate, source, parseOptions)
              : await generate(source, parseOptions)
            debug('generated code', generatedCode)
            debug('sourcemap', map, sourceMap)

            if (code === generatedCode) return

            if (client) getLoadedLocales(context).add(id)

            const hmrCode =
              isHmr && bundledDev ? await genImportsHmrCode(context, id, langInfo, ast) : ''
            return result(generatedCode + hmrCode)
          }
        }
      }
    }
  } satisfies UnpluginOptions
}

type GeneratorLike = (
  source: string | Buffer,
  options: CodeGenOptions
) => Promise<CodeGenResult<unknown>> | CodeGenResult<unknown>

function getGenerator(ext: string, fallback: GeneratorLike = generateJSON) {
  if (/\.?json5?$/.test(ext)) {
    return generateJSON
  }

  if (/\.?ya?ml$/.test(ext)) {
    return generateYAML
  }

  if (/\.?[cm]?js$/.test(ext)) {
    return generateJavaScript
  }

  if (/\.?[cm]?ts$/.test(ext)) {
    return generateTypescript
  }

  return fallback
}

/**
 * A JS / TS custom block is a module (`export default { ... }`, which may import other modules, as
 * a `src` file does), or only the object of the messages (#548). Generate it as it is, and wrap it
 * with `export default` when that fails
 */
async function generateJsTsBlock(
  generate: GeneratorLike,
  source: string,
  options: CodeGenOptions
): Promise<CodeGenResult<unknown>> {
  try {
    return await generate(source, options)
  } catch (error) {
    try {
      return await generate(`export default ${source.replace(/^[\s;]+/, '')}`, options)
    } catch (wrappedError) {
      // report the error of the form that the block is written in
      throw /^\s*export\s+default\b/m.test(source) ? error : wrappedError
    }
  }
}

function normalizeConfigResolveAlias(
  resolve: any,
  framework: UnpluginContextMeta['framework']
): any {
  if (resolve && resolve.alias) {
    return resolve
  }

  if (!resolve) {
    if (framework === 'vite') {
      return { alias: [] }
    } else if (framework === 'webpack') {
      return { alias: {} }
    }
  } else if (!resolve.alias) {
    if (framework === 'vite') {
      resolve.alias = []
      return resolve
    } else if (framework === 'webpack') {
      resolve.alias = {}
      return resolve
    }
  }
}

const MERGE_DEEP_CODE = `const isObject = (item) => item && typeof item === 'object' && !Array.isArray(item);

// a message is an object, too, as it is compiled
const isMessage = (item) => (item.t === 0 || item.type === 0) && ('b' in item || 'body' in item);

const mergeDeep = (target, ...sources) => {
  for (const source of sources) {
    if (isObject(target) && isObject(source)) {
      for (const key in source) {
        if (isObject(source[key])) {
          if (!isObject(target[key])) {
            target[key] = {};
          } else if (isMessage(target[key]) && isMessage(source[key])) {
            // the text of the later file is used. Nested messages of the key are kept
            delete target[key].b;
            delete target[key].body;
          }
          mergeDeep(target[key], source[key]);
        } else {
          target[key] = source[key];
        }
      }
    }
  }

  return target;
}`

/**
 * Compare the paths of two resources, so that the bundle always merges them in the same order. `glob()` returns them in
 * the order in which it has read their folders, which changes from build to build (#834). The ones in upper folders come
 * first, so that those in subfolders override them, and on the same level the names decide
 */
function compareResourcePaths(a: string, b: string): number {
  const namesA = a.split('/')
  const namesB = b.split('/')
  const i = namesA.findIndex((name, index) => name !== namesB[index])
  if (i === -1 || namesA.length !== namesB.length) {
    return namesA.length - namesB.length
  }
  return namesA[i] < namesB[i] ? -1 : 1
}

/** Finds the files that `include` matches, without those that `exclude` matches, as the transform filter does */
export async function findResources(include: string[], exclude?: string[]): Promise<string[]> {
  const found = new Map<string, string[]>()
  for (const inc of include) {
    found.set(inc, (await search(inc, exclude)).sort(compareResourcePaths))
  }
  // With `['../*/locales/*.json', 'locales/*.json']`, the files of the app come last, so that they override the others
  const own = new Set([...found].flatMap(([inc, paths]) => (startsOutside(inc) ? [] : paths)))
  const resources = [...found].flatMap(([inc, paths]) =>
    startsOutside(inc) ? paths.filter(path => !own.has(path)) : paths
  )
  return [...new Set(resources)]
}

async function generateBundleResources(
  resources: string[],
  isProduction: boolean,
  {
    forceStringify = false,
    isGlobal = false,
    onlyLocales = [],
    strictMessage = true,
    escapeHtml = false,
    jit = true,
    transformI18nBlock = undefined,
    usedKeyFilter = undefined
  }: {
    forceStringify?: boolean
    isGlobal?: boolean
    onlyLocales?: string[]
    strictMessage?: boolean
    escapeHtml?: boolean
    jit?: boolean
    transformI18nBlock?: PluginOptions['transformI18nBlock']
    usedKeyFilter?: CodeGenOptions['usedKeyFilter']
  }
) {
  const codes = []
  for (const res of resources) {
    debug(`${res} bundle loading ...`)

    // eslint-disable-next-line regexp/no-unused-capturing-group -- ignore
    if (/\.(json5?|ya?ml)$/.test(res)) {
      const { ext, name } = parsePath(res)
      const source = await getRaw(res)
      const generate = /json5?/.test(ext) ? generateJSON : generateYAML
      const parseOptions = getOptions(res, isProduction, {}, false, {
        isGlobal,
        jit,
        onlyLocales,
        strictMessage,
        escapeHtml,
        forceStringify,
        transformI18nBlock,
        usedKeyFilter
      }) as CodeGenOptions
      parseOptions.type = 'bare'
      const { code } = generate(source, parseOptions)

      debug('generated code', code)
      codes.push(`${JSON.stringify(name)}: ${code}`)
    }
  }

  return `${MERGE_DEEP_CODE}

export default mergeDeep({},
  ${codes.map(code => `{${code}}`).join(',\n')}
);`
}

async function getCode(
  source: string,
  filename: string,
  sourceMap: boolean,
  query: VueQuery,
  parser: ReturnType<typeof getVueCompiler>['parse'],
  framework: UnpluginContextMeta['framework'] = 'vite'
): Promise<string> {
  const { index, issuerPath } = query
  if (!isNumber(index)) {
    raiseError(`unexpected index: ${index}`)
  }

  if (framework === 'webpack') {
    if (issuerPath) {
      // via `src=xxx` of SFC
      debug(`getCode (webpack) ${index} via issuerPath`, issuerPath)
      return await getRaw(filename)
    } else {
      const result = parser(await getRaw(filename), {
        sourceMap,
        filename
      })
      const block = result.descriptor.customBlocks[index!]
      if (block) {
        const code = block.src ? await getRaw(resolveBlockSrc(block.src, filename)) : block.content
        debug(`getCode (webpack) ${index} from SFC`, code)
        return code
      } else {
        return source
      }
    }
  } else {
    return source
  }
}

function isCustomBlock(query: VueQuery): boolean {
  return (
    !isEmptyObject(query) &&
    'vue' in query &&
    (query['type'] === 'custom' || // for webpack (vue-loader)
      query['type'] === 'i18n' || // for vite (@vite/plugin-vue)
      query['blockType'] === 'i18n') // for webpack (vue-loader)
  )
}

function getOptions(
  filename: string,
  isProduction: boolean,
  query: VueQuery,
  sourceMap: boolean,
  {
    inSourceMap = undefined,
    forceStringify = false,
    isGlobal = false,
    onlyLocales = [],
    allowDynamic = false,
    strictMessage = true,
    escapeHtml = false,
    jit = true,
    transformI18nBlock = null,
    usedKeyFilter = undefined
  }: {
    inSourceMap?: RawSourceMap
    forceStringify?: boolean
    isGlobal?: boolean
    onlyLocales?: string[]
    allowDynamic?: boolean
    strictMessage?: boolean
    escapeHtml?: boolean
    jit?: boolean
    transformI18nBlock?: PluginOptions['transformI18nBlock'] | null
    usedKeyFilter?: CodeGenOptions['usedKeyFilter']
  }
): Record<string, unknown> {
  const mode: DevEnv = isProduction ? 'production' : 'development'

  const baseOptions = {
    filename,
    sourceMap,
    inSourceMap,
    forceStringify,
    allowDynamic,
    strictMessage,
    escapeHtml,
    jit,
    onlyLocales,
    usedKeyFilter,
    env: mode,
    transformI18nBlock,
    onWarn: (msg: string): void => {
      warn(`${filename} ${msg}`)
    },
    onError: (
      msg: string,
      extra?: NonNullable<Parameters<NonNullable<CodeGenOptions['onError']>>>[1]
    ): void => {
      const codeFrame = generateCodeFrame(
        extra?.source || extra?.location?.source || '',
        extra?.location?.start.column,
        extra?.location?.end.column
      )
      const errMssage = `${msg} (error code: ${extra?.code}) in ${filename}
  target message: ${extra?.source}
  target message path: ${extra?.path}

  ${codeFrame}
`
      error(errMssage)
      throw new Error(errMssage)
    }
  }

  if (isCustomBlock(query)) {
    return assign(baseOptions, {
      type: 'sfc',
      locale: isString(query.locale) ? query.locale : '',
      isGlobal: isGlobal || !!query.global
    })
  } else {
    return assign(baseOptions, {
      type: 'plain',
      isGlobal: false
    })
  }
}

function resolveBlockSrc(src: string, sfcFilename: string): string {
  if (src.startsWith('.') || (!src.startsWith('/') && !/^[a-z]:[/\\]/i.test(src))) {
    return resolve(dirname(sfcFilename), src)
  }
  return src
}

function getVirtualId(id: string, framework: UnpluginContextMeta['framework'] = 'vite') {
  // prettier-ignore
  return framework === 'vite'
    ? id.startsWith(VIRTUAL_PREFIX)
      ? id.slice(VIRTUAL_PREFIX.length)
      : ''
    : id
}

function asVirtualId(id: string, framework: UnpluginContextMeta['framework'] = 'vite') {
  return framework === 'vite' ? VIRTUAL_PREFIX + id : id
}

async function getRaw(path: string): Promise<string> {
  return fs.readFile(path, { encoding: 'utf-8' })
}
