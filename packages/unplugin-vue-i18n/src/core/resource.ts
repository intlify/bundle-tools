import {
  DynamicResourceError,
  generateJavaScript,
  generateJSON,
  generateTypescript,
  generateYAML
} from '@intlify/bundle-utils'
import { assign, generateCodeFrame, isEmptyObject } from '@intlify/shared'
import { createFilter } from '@rollup/pluginutils'
import createDebug from 'debug'
import { genImport, genSafeVariableName } from 'knitwork'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { dirname, parse as parsePath, resolve } from 'node:path'
import { isAbsolute, join, normalize } from 'pathe'
import { escapePath, globSync, isDynamicPattern } from 'tinyglobby'
import { parse } from 'vue/compiler-sfc'
import { checkVuePlugin, error, getVitePlugin, raiseError, resolveNamespace, warn } from '../utils'
import { getVueCompiler, parseVueRequest } from '../vue'
import {
  findLocales,
  genBundleHmrCode,
  genImportsHmrCode,
  genResourceHmrCode,
  HMR_CLIENT_CODE,
  INTLIFY_HMR_IMPORT_ID,
  isClient
} from './hmr'

import type { CodeGenOptions, CodeGenResult } from '@intlify/bundle-utils'
import type { RollupPlugin, UnpluginContextMeta, UnpluginOptions } from 'unplugin'
import type { ResolvedOptions } from '../core/options'
import type { SFCLangFormat } from '../types'
import type { VueCompilerParser, VueQuery } from '../vue'
import type { ViteHookContext } from './hmr'

const INTLIFY_BUNDLE_IMPORT_ID = '@intlify/unplugin-vue-i18n/messages'
const VIRTUAL_PREFIX = '\0'

// Marks the import of a JSON, JSON5 or YAML file in a locale file or an `<i18n>` block, so that the
// file is compiled although `include` does not match it (#787, #793). Other imports of the same file,
// such as in the app, stay as they are
const IMPORTED_QUERY = '?intlify-imported'
const importedRE = /\.(?:json5?|ya?ml)\?(?:.*&)?intlify-imported\b/

const supportedFileExtensionsRE = /\.(?:json5?|ya?ml|[c|m]?[j|t]s)$/
const RE_SFC_I18N_CUSTOM_BLOCK = /\?vue&type=i18n/
const RE_SFC_I18N_WEBPACK_CUSTOM_BLOCK = /blockType=i18n/

const debug = createDebug(resolveNamespace('resource'))

/** Slash-stable path key for virtual ids and HMR lookup. */
export function normalizeResourcePath(file: string): string {
  return normalize(file)
}

/**
 * Helper to handle both rspack/webpack due to similar API
 */
type WebpackLikeCompiler = Parameters<
  NonNullable<UnpluginOptions['rspack'] | UnpluginOptions['webpack']>
>[0]

type PluginCtx = {
  prod: boolean
  sourceMap: boolean
  hmr: boolean
  bundledDev: boolean
}

export function resourcePlugin(opts: ResolvedOptions, meta: UnpluginContextMeta): UnpluginOptions {
  // the ids of the locale files and `<i18n>` blocks that a page of the Vite dev server has loaded
  const locales = new Set<string>()

  /**
   * Build (include, exclude) for `createFilter` in the rolldown-vite / webpack / rspack path.
   * - When the user specifies `include`, append the SFC custom-block matcher and pass through `exclude`.
   * - When the user does not specify `include`, match only the SFC custom blocks: no resource
   *   file is pre-compiled, as documented (and as on the rollup-vite path and in v11).
   *
   * Note: `opts.exclude` becomes `['**\/**']` when no include is set (legacy behavior baked into
   * `core/options.ts`). That would also exclude the custom blocks, so we deliberately drop it.
   */
  function resolveIncludeExclude(): Parameters<typeof createFilter> {
    const customBlockInclude =
      meta.framework === 'vite' ? RE_SFC_I18N_CUSTOM_BLOCK : RE_SFC_I18N_WEBPACK_CUSTOM_BLOCK
    return opts.include
      ? [[...opts.include, customBlockInclude], opts.exclude]
      : [[customBlockInclude], undefined]
  }

  /**
   * Build (include, exclude) for `createFilter` in the rollup-vite (legacy) path.
   * Preserves the historical behavior where omitting `include` means "exclude everything"
   * (driven by `opts.exclude === ['**\/**']`).
   */
  function resolveIncludeExcludeForLegacy(): Parameters<typeof createFilter> {
    const customBlockInclude =
      meta.framework === 'vite' ? RE_SFC_I18N_CUSTOM_BLOCK : RE_SFC_I18N_WEBPACK_CUSTOM_BLOCK
    return opts.include
      ? [[...opts.include, customBlockInclude], opts.exclude]
      : [undefined, opts.exclude]
  }

  let _filter: ReturnType<typeof createFilter> | null = null
  let hasViteJsonPlugin = false

  /**
   * Lazily resolves the active filter based on the bundler in use.
   * - webpack / rspack: regex-based filter (eagerly seeded by `sharedWebpackLikePlugin`).
   * - vite with `vite:json` plugin (rollup-vite): legacy include/exclude path.
   * - vite without `vite:json` plugin (rolldown-vite, v8+): regex-based filter.
   *
   * The returned wrapper composes `linkedResourcePaths`, so files behind symbolic links pass, too.
   */
  async function getFilter(): Promise<(val: string) => boolean> {
    if (_filter == null) {
      if (meta.framework === 'webpack' || meta.framework === 'rspack') {
        debug('Using filter for webpack/rspack')
        _filter = createFilter(...resolveIncludeExclude())
      } else if (hasViteJsonPlugin) {
        debug('Using filter for rollup-vite')
        _filter = createFilter(...resolveIncludeExcludeForLegacy())
      } else {
        debug('Using filter for rolldown-vite')
        _filter = createFilter(...resolveIncludeExclude())
      }
    }
    return (val: string) => _filter!(val) || isLinkedResource(val)
  }

  /**
   * vite 8 (rolldown) ships `builtin:vite-json`, which reads `.json` / `.json5`
   * files as JSON. Our `enforce: 'pre'` transform compiles a locale resource to
   * JS and returns `moduleType: 'js'` (see `result()`), which tells rolldown the
   * module is JavaScript, so `builtin:vite-json` leaves it alone. JSON / JSON5
   * resources and SFC `lang.json` / `lang.json5` blocks therefore go through
   * `transform` like YAML / JS / TS, with no virtual ids.
   */

  debug(`vue-i18n alias name: ${opts.module}`)

  // updated during compiler configuration
  const ctx: PluginCtx = {
    prod: false,
    sourceMap: false,
    hmr: false,
    bundledDev: false
  }

  // NOTE: webpack cannot dynamically resolve vue compiler, so use the compiler statically with import syntax
  let vuePlugin: RollupPlugin | null = null
  const getSfcParser = () => (vuePlugin ? getVueCompiler(vuePlugin).parse : parse)

  // The files that `include` matches. When they change, this is another set
  let resourcePaths = new Set<string>()
  // The ones since the start, with those that are removed, as they can come back
  const knownPaths = new Set<string>()
  // The real paths of the resources that `include` reaches through a symbolic link, such as those of a
  // workspace package in `node_modules`. Bundlers resolve links, so the id of such a resource is its
  // real path, which `include` does not match (#779)
  let linkedResourcePaths = new Set<string>()
  const isLinkedResource = (path: string) => linkedResourcePaths.has(normalizeResourcePath(path))
  // The folders behind these links since the start: pairs of the path in `include` and the real path
  const linkedDirs = new Map<string, [string, string]>()

  /** Get the real path of a file or a folder. If it is behind a symbolic link, remember the link */
  function followLink(path: string): string {
    const realPath = getRealPath(path)
    if (realPath !== path) {
      const dirs = getLinkedDir(path, realPath)
      linkedDirs.set(dirs.join(), dirs)
    }
    return realPath
  }

  // The folders that can get new resources
  let resourceDirs = new Set<string>()
  // The resources that the last search has found outside of `node_modules`, with their real paths
  let lastResources: Map<string, string> | undefined

  /** `exclude` and the `node_modules` folders below the start of a pattern, which can take seconds to search */
  const excludeModules = (pattern: string) => [
    ...(opts.exclude || []),
    join(getBaseDir(pattern), '**/node_modules/**')
  ]

  /** Find the files that `include` matches, with their real paths */
  function findResources({ inModules }: { inModules: boolean }): Map<string, string> {
    const resources = new Map<string, string>()
    for (const pattern of opts.include || []) {
      const paths = search(pattern, inModules ? opts.exclude : excludeModules(pattern))
      for (const path of paths.sort(compareResourcePaths)) {
        if (!canHaveMessages(path)) continue
        // Editors create a file empty, so wait for its messages, unless it is there from the start
        if (lastResources && !resourcePaths.has(path) && isEmpty(path)) continue
        resources.set(path, followLink(path))
      }
    }
    return resources
  }

  /** Search the resources again, as files can be added and removed while a dev server or a watch mode runs (#794) */
  function searchResources() {
    // Such as `**/locales/*.json`, `include` can also match files in `node_modules`. These rarely change, so
    // search them again only if other files have changed
    const found = findResources({ inModules: false })
    if (lastResources && isSameMap(found, lastResources)) return

    const resources = findResources({ inModules: true })
    lastResources = found
    resourcePaths = new Set(resources.keys())
    linkedResourcePaths = new Set()
    for (const [path, realPath] of resources) {
      knownPaths.add(path)
      if (path !== realPath) linkedResourcePaths.add(realPath)
    }
    resourceDirs = new Set(
      (opts.include || []).flatMap(pattern =>
        findResourceDirs(pattern, excludeModules(pattern)).map(followLink)
      )
    )
  }

  /**
   * Get the folders to watch for new resources: those where the last wildcards of a pattern start, such as each
   * `locales` folder of `/src/**\/locales/*.json`, and those that have resources. Nested ones are left out, and so
   * are the ones that have an ignored folder in them
   */
  function getWatchDirs(ignored: string[]): string[] {
    const watched: string[] = []
    // The slash at the end sorts a folder right before those in it
    for (const dir of [...resourceDirs, ...getFileDirs()].map(withSlash).sort()) {
      if (ignored.some(other => withSlash(other).startsWith(dir))) continue
      if (!watched.length || !dir.startsWith(watched.at(-1)!)) watched.push(dir)
    }
    return watched.map(dir => dir.slice(0, -1))
  }

  /** Get the folders that have resources */
  const getFileDirs = () => new Set([...(lastResources?.values() || [])].map(path => dirname(path)))

  /** Whether a changed file adds or removes a resource */
  async function isResourceChange(file: string): Promise<boolean> {
    if (resourcePaths.has(file) || isLinkedResource(file)) return !fs.existsSync(file)
    if (!canHaveMessages(file) || isEmpty(file)) return false
    const filter = await getFilter()
    if (filter(file)) return true
    // This can be the real path of a file behind a link, which `include` does not match
    const path = normalizeResourcePath(file)
    return [...linkedDirs.values()].some(
      ([dir, realDir]) => path.startsWith(realDir) && filter(dir + path.slice(realDir.length))
    )
  }

  // The resources of the bundle that each environment of the Vite dev server has loaded
  const bundledPaths = new WeakMap<object, Set<string>>()

  const bundleId = asVirtualId(INTLIFY_BUNDLE_IMPORT_ID, meta.framework)

  /** Get the bundle of an environment of the Vite dev server once if its resources have changed */
  function takeOutdatedBundle<T>(environment: {
    moduleGraph: { getModuleById: (id: string) => T | undefined }
  }): T | undefined {
    const paths = bundledPaths.get(environment)
    if (!paths || paths === resourcePaths) return
    bundledPaths.set(environment, resourcePaths)
    return environment.moduleGraph.getModuleById(bundleId)
  }

  function result(code: string) {
    if (meta.framework === 'vite') {
      // `moduleType: 'js'` tells rolldown (Vite 8) that the code is JavaScript now, so
      // `builtin:vite-json` does not read it as JSON. A JSON file imported through a
      // root-relative path (e.g. `/src/locales/en.json`) is not virtualized, and reaches here.
      return { code, map: { mappings: '' }, moduleType: 'js' as const }
    }

    // NOTE: `map` property breaks virtuals in webpack/rspack
    return { code }
  }

  // webpack/rspack
  function sharedWebpackLikePlugin(compiler: WebpackLikeCompiler) {
    ctx.prod = compiler.options.mode !== 'development'
    ctx.sourceMap = !!compiler.options.devtool
    debug(`${meta.framework}: isProduction = ${ctx.prod}, sourceMap = ${ctx.sourceMap}`)

    // Eagerly compute the filter — webpack/rspack `Rule.include` is sync-only.
    // Seed the lazy cache so `getFilter()` reuses the same instance.
    const syncFilter = createFilter(...resolveIncludeExclude())
    _filter = syncFilter

    compiler.options.resolve.alias = {
      ...compiler.options.resolve.alias,
      [opts.module]: opts.vueI18nAliasPath
    }
    debug(`set ${opts.module}: ${opts.vueI18nAliasPath}`)

    // NOTE: this must be synchronous, as the bundler applies the plugins of this list only once, right
    // after this one (#819). A `DefinePlugin` in the config of the user is applied first, so its values win
    compiler.options.plugins.push(
      // @ts-expect-error -- FIXME: webpack type
      new compiler.webpack.DefinePlugin({
        __VUE_I18N_FULL_INSTALL__: JSON.stringify(opts.fullInstall),
        __INTLIFY_DROP_MESSAGE_COMPILER__: JSON.stringify(opts.dropMessageCompiler),
        __INTLIFY_PROD_DEVTOOLS__: 'false'
      })
    )
    debug(`set __VUE_I18N_FULL_INSTALL__ is '${opts.fullInstall}'`)
    debug(`set __INTLIFY_DROP_MESSAGE_COMPILER__ is '${opts.dropMessageCompiler}'`)

    // NOTE: avoid further transformation after i18n resources have been transformed into javascript.
    compiler.options.module.rules.push(
      {
        test: /\.(json5?|ya?ml)$/,
        type: 'javascript/auto',
        include: resource => syncFilter(resource) || isLinkedResource(resource)
      },
      // The same for the files of `<i18n src>` blocks, which `include` does not need to match (#792).
      // This also covers `<i18n lang="json">` with `experimentalInlineMatchResource` of vue-loader,
      // which makes it a JSON module (`App.vue.json`)
      { resourceQuery: RE_SFC_I18N_WEBPACK_CUSTOM_BLOCK, type: 'javascript/auto' },
      // The same for the files that locale files and blocks import. The config of the user can have
      // a rule that reads these formats with `type: 'json'` and its own `parse` function
      {
        test: /\.(json5?|ya?ml)$/,
        resourceQuery: /[?&]intlify-imported\b/,
        type: 'javascript/auto',
        parser: { parse: null }
      }
    )

    // TODO:
    //  HMR for webpack/rspack
  }

  return {
    name: resolveNamespace('resource'),

    /**
     * NOTE:
     * vite: early ('pre') transform for json and SFC's custom blocks
     * because these are transformed into javascript code by `vite:json` plugin.
     *
     * webpack/rspack: late ('post') transform because we rely on vue-loader to generate the request queries.
     */
    enforce: meta.framework === 'vite' ? 'pre' : 'post',

    rspack: sharedWebpackLikePlugin,
    webpack: sharedWebpackLikePlugin,

    vite: {
      config() {
        const defineConfig = {
          define: {
            __VUE_I18N_FULL_INSTALL__: opts.fullInstall,
            __INTLIFY_DROP_MESSAGE_COMPILER__: opts.dropMessageCompiler,
            __VUE_I18N_PROD_DEVTOOLS__: false
          }
        }
        debug('define Config:', defineConfig)

        const aliasConfig = {
          resolve: {
            alias: {
              [opts.module]: opts.vueI18nAliasPath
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

        ctx.prod = config.isProduction
        ctx.sourceMap = config.command === 'build' ? !!config.build.sourcemap : false
        // the hook of vue-i18n is only in development. Vitest sets `server.hmr: false`
        ctx.hmr = opts.hmr && config.command === 'serve' && !ctx.prod && config.server.hmr !== false
        ctx.bundledDev = !!(config.experimental as { bundledDev?: boolean }).bundledDev
        debug(
          `configResolved: isProduction = ${ctx.prod}, sourceMap = ${ctx.sourceMap}, hmr = ${ctx.hmr}`
        )

        /**
         * NOTE(kazupon):
         * Override `vite:json` plugin transform to prevent it from re-processing
         * JSON files that unplugin-vue-i18n has already compiled.
         *
         * Detect the builder by checking whether `vite:json` exists in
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
             * NOTE:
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
            // @ts-expect-error -- ignore
            return orgTransform.apply(this, [code, id])
          }

          if (isObjectHook) {
            transform.handler = overrideJson as typeof transform.handler
          } else {
            jsonPlugin.transform = overrideJson as typeof jsonPlugin.transform
          }
        }
      },

      // Vite watches only its root, so add the folders outside of it
      configureServer({ config, watcher }) {
        searchResources()
        const root = getRealPath(config.root)
        watcher.add(getWatchDirs([root]).filter(dir => !isInside(dir, root)))
      },

      // the bundled dev server does not call this
      hotUpdate: {
        // after Vite adds the modules whose `import.meta.glob` matches an added or removed file
        order: 'post',
        async handler({ type, file, modules }) {
          // A removed locale file cannot accept the update, but the modules that import it can
          const removed = type === 'delete' && !fs.existsSync(file)
          const affected = modules.flatMap(mod =>
            removed && mod.file === file && locales.has(mod.id!)
              ? [...mod.importers].filter(importer => importer.id !== bundleId)
              : mod
          )
          // Load the bundle again if its files have changed. This reloads the page, unless a module accepts it
          if (await isResourceChange(file)) searchResources()
          const bundle = takeOutdatedBundle(this.environment)
          if (bundle) affected.push(bundle)
          if (isClient(this as ViteHookContext)) {
            affected.push(...(findLocales(affected, locales) as typeof modules))
          }
          return [...new Set(affected)]
        }
      }
    },

    async resolveId(id: string, importer: string | undefined) {
      debug('resolveId', id, 'from', importer)
      if (id === INTLIFY_BUNDLE_IMPORT_ID || id === INTLIFY_HMR_IMPORT_ID) {
        return asVirtualId(id, meta.framework)
      }
      // JSON / JSON5 resources keep their real ids on vite 8 now; `transform` compiles them and
      // returns `moduleType: 'js'` so `builtin:vite-json` does not re-read them (see `result()`).
    },

    loadInclude(id: string) {
      const virtualId = getVirtualId(id, meta.framework)
      return virtualId === INTLIFY_BUNDLE_IMPORT_ID || virtualId === INTLIFY_HMR_IMPORT_ID
    },

    // webpack, rspack and `vite build --watch` call this for each build. The Vite dev server calls it for each
    // environment at the start, and has already searched the resources in `configureServer()`
    buildStart() {
      const { environment } = this as ViteHookContext
      if (!lastResources || environment?.mode !== 'dev') searchResources()
    },

    async load(id: string) {
      debug('load', id)
      if (INTLIFY_HMR_IMPORT_ID === getVirtualId(id, meta.framework)) {
        return result(HMR_CLIENT_CODE)
      }
      if (INTLIFY_BUNDLE_IMPORT_ID === getVirtualId(id, meta.framework)) {
        searchResources()
        const { environment } = this as ViteHookContext
        if (environment && !bundledPaths.has(environment)) {
          bundledPaths.set(environment, resourcePaths)
        }
        // As in `<i18n>` blocks, leave out the locales that are not in `onlyLocales`. The locale of a
        // file is its name
        const { onlyLocales } = opts
        const paths = [...resourcePaths].filter(
          path => !onlyLocales.length || onlyLocales.includes(parsePath(path).name)
        )
        // Return an empty bundle rather than nothing, with a warning: with nothing, Vite reads the
        // virtual id as a file and fails with an unclear error (the id has a NUL byte), and webpack
        // and rspack give an empty module silently.
        if (paths.length === 0) {
          const names = onlyLocales.length ? '`include` and `onlyLocales`' : '`include`'
          warn(
            `\`${INTLIFY_BUNDLE_IMPORT_ID}\` is imported, but no locale resources match ${names}`
          )
        }
        const hmr = ctx.hmr && isClient(this as ViteHookContext)
        const code = generateBundleResources(paths, hmr)

        // watch resources to invalidate on change (webpack). Removed ones can come back, but the Vite dev
        // server cannot resolve them. It notices them by itself
        for (const p of environment?.mode === 'dev' ? paths : knownPaths) {
          this.addWatchFile(p)
        }

        // webpack and rspack: watch the folders to notice new files. Leave out the ones that have the output in
        // them, as each build changes it, or a `node_modules` folder, as webpack reads all files of a folder
        const native = this.getNativeBuildContext?.()
        if (native?.framework === 'webpack' || native?.framework === 'rspack') {
          const { context, outputPath } = native.compiler
          const fileDirs = getFileDirs()
          const watched = getWatchDirs([
            getRealPath(context),
            getRealPath(outputPath),
            ...findPackageDirs(fileDirs)
          ])
          for (const dir of watched) native.loaderContext?.addContextDependency(dir)
          // If resources can also be in other folders, search them in each build
          const baseDirs = (opts.include || []).map(pattern =>
            getRealPath(resolve(getBaseDir(pattern)))
          )
          const isWatched = (dir: string) => watched.some(other => isInside(dir, other))
          if (![...baseDirs, ...fileDirs].every(isWatched)) native.loaderContext?.cacheable(false)
        }

        return result(code)
      }
    },

    transformInclude(id) {
      debug('transformInclude', id)
      if (meta.framework === 'vite') {
        return true
      }

      // For webpack/rspack: `_filter` is guaranteed initialized by `sharedWebpackLikePlugin`
      // before the bundler ever invokes `transformInclude`. Defensive bootstrap for safety.
      const f = _filter ?? createFilter(...resolveIncludeExclude())
      if (_filter == null) {
        _filter = f
      }
      const filter = (v: string) => f(v) || isLinkedResource(v)

      const { filename, query } = parseVueRequest(id)

      // A custom block of vue-loader, inline or with `src`. As on Vite, `include` does not matter for
      // `<i18n>` (#792). Other blocks must not get a loader here, so that vue-loader ignores them
      if (query.type === 'custom') {
        return query.blockType === 'i18n'
      }

      // vue file or virtual bundle
      if (filename.endsWith('vue') || filename.endsWith(INTLIFY_BUNDLE_IMPORT_ID)) {
        return true
      }

      // a file that a locale file or a custom block imports
      if (importedRE.test(id)) {
        return true
      }

      // locale resource. On Windows, its id has `\`
      return (
        supportedFileExtensionsRE.test(filename) &&
        filter(filename) &&
        (resourcePaths.has(normalizeResourcePath(id)) || isLinkedResource(id))
      )
    },

    async transform(code, id) {
      const { filename, query } = parseVueRequest(id)
      debug('transform', id, JSON.stringify(query), filename)

      let langInfo = opts.defaultSFCLang

      // On the dev server, Vite adds `?v=` to the ids of the JS and TS files in `node_modules`
      const path = id.replace(/\?v=[\w.-]+$/, '')

      const filter = await getFilter()
      const transformImport = (source: string, isMessages: boolean) =>
        markImport(source, isMessages, filename, filter)
      // a file that a locale file or an `<i18n>` block imports
      const isImported = importedRE.test(id)
      if (isImported && isLoaded(code, filename)) return

      const context = this as ViteHookContext
      const hmr = ctx.hmr && isClient(context)

      // virtual @intlify/unplugin-vue-i18n/messages
      if (!query.vue && (isImported || (supportedFileExtensionsRE.test(path) && filter(path)))) {
        langInfo = parsePath(filename).ext as SFCLangFormat

        const generate = getGenerator(langInfo)
        const parseOptions = getOptions(filename, ctx, query, {
          ...opts,
          transformI18nBlock: undefined,
          transformImport
        })

        debug('parseOptions', parseOptions)

        try {
          const { ast, code: generatedCode, map } = generate(code, parseOptions)

          debug('generated code', generatedCode)
          debug('sourcemap', map, ctx.sourceMap)

          let hmrCode = ''
          if (hmr) {
            locales.add(id)
            // the code of a JS / TS resource that exports a function (`allowDynamic`) ends in another way
            if (/\bexport default resource\s*$/.test(generatedCode)) {
              hmrCode += genResourceHmrCode(context, id)
            }
            if (ctx.bundledDev) hmrCode += await genImportsHmrCode(context, id, langInfo, ast)
          }

          if (code === generatedCode && !hmrCode) return

          return result(generatedCode + hmrCode)
        } catch (err) {
          if (err instanceof DynamicResourceError) {
            error(
              `Unable to precompile or optimize \`${filename}\` - excluding from virtual bundle \`${INTLIFY_BUNDLE_IMPORT_ID}\`.\n`,
              err
            )
            // transform to empty resource to ensure a working merged bundle
            return `export default {}`
          } else {
            throw err
          }
        }
      }

      // for Vue SFC
      if (isCustomBlock(query)) {
        langInfo = opts.defaultSFCLang
        if (query.lang && query.lang !== 'i18n') {
          langInfo = query.lang as SFCLangFormat
        }
        debug('langInfo', langInfo)

        const parseOptions = getOptions(filename, ctx, query, {
          ...opts,
          allowDynamic: false,
          transformI18nBlock: undefined,
          transformImport
        })
        debug('parseOptions', parseOptions)

        let source = getCode(code, filename, ctx.sourceMap, query, getSfcParser(), meta)
        // On webpack and rspack, `getCode()` reads the file of the block itself. Say so, otherwise
        // webpack keeps the old messages in watch mode and in its persistent cache (#798)
        if (meta.framework !== 'vite') {
          this.addWatchFile(filename)
        }

        if (typeof opts.transformI18nBlock === 'function') {
          const modifiedSource = opts.transformI18nBlock(source)
          if (modifiedSource && typeof modifiedSource === 'string') {
            source = modifiedSource
          } else {
            warn('transformI18nBlock should return a string')
          }
        }

        const generate = getGenerator(langInfo, generateYAML)
        const {
          ast,
          code: generatedCode,
          map
        } = /\.?[cm]?[jt]s$/.test(langInfo)
          ? generateJsTsBlock(generate, source, parseOptions)
          : generate(source, parseOptions)
        debug('generated code', generatedCode)
        debug('sourcemap', map, ctx.sourceMap)

        if (code !== generatedCode) {
          let hmrCode = ''
          if (hmr) {
            locales.add(id)
            if (ctx.bundledDev) hmrCode = await genImportsHmrCode(context, id, langInfo, ast)
          }
          return result(generatedCode + hmrCode)
        }
      }
    }
  } as UnpluginOptions
}
type GeneratorLike = (source: string | Buffer, options: CodeGenOptions) => CodeGenResult<unknown>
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
function generateJsTsBlock(
  generate: GeneratorLike,
  source: string,
  options: CodeGenOptions
): CodeGenResult<unknown> {
  try {
    return generate(source, options)
  } catch (error) {
    try {
      return generate(`export default ${source.replace(/^[\s;]+/, '')}`, options)
    } catch (wrappedError) {
      // report the error of the form that the block is written in
      throw /^\s*export\s+default\b/m.test(source) ? error : wrappedError
    }
  }
}

function generateBundleResources(resources: string[], hmr: boolean) {
  const codes = []
  const sources: string[] = []
  const imports: { statement: string; varName: string }[] = []
  for (const filename of resources) {
    debug(`${filename} bundle loading ...`)
    const { name } = parsePath(filename)
    const varName = genSafeVariableName(
      [name, createHash('sha256').update(filename).digest('hex').substring(0, 8)].join('_')
    )
    imports.push({ statement: genImport(filename, varName), varName })
    codes.push(`${JSON.stringify(name)}: ${varName}`)
    sources.push(`[${JSON.stringify(name)}, ${varName}]`)
  }

  const importStatements = imports.map(x => x.statement).join('\n')

  return `
${importStatements}

const isObject = (item) => item && typeof item === 'object' && !Array.isArray(item);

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
}
${
  hmr
    ? genBundleHmrCode(sources)
    : `
export default mergeDeep({},
  ${codes.map(code => `{ ${code} }`).join(',\n  ')}
);`
}`
}

function getCode(
  source: string,
  filename: string,
  sourceMap: boolean,
  query: VueQuery,
  parser: VueCompilerParser,
  meta: UnpluginContextMeta
): string {
  if (query.index == null) {
    raiseError(`unexpected index: ${query.index}`)
  }

  if (meta.framework === 'vite') {
    return source
  }

  // via `src=xxx` of SFC
  if (query.issuerPath) {
    debug(`getCode (${meta.framework}) ${query.index} via issuerPath`, query.issuerPath)
    return readFile(filename)
  }

  const result = parser(readFile(filename), { sourceMap, filename })
  const block = result.descriptor.customBlocks[query.index!]
  if (block) {
    const code = block.src ? readFile(resolveBlockSrc(block.src, filename)) : block.content
    debug(`getCode (${meta.framework}) ${query.index} from SFC`, code)
    return code
  }

  return source
}

function isCustomBlock(query: VueQuery): boolean {
  return (
    !isEmptyObject(query) &&
    'vue' in query &&
    (query['type'] === 'custom' || // for vite (@vite-plugin-vue)
      query['type'] === 'i18n' || // for webpack (vue-loader)
      query['blockType'] === 'i18n') // for webpack (vue-loader)
  )
}

function getOptions(
  filename: string,
  ctx: PluginCtx,
  query: VueQuery,
  opts: CodeGenOptions & Pick<ResolvedOptions, 'globalSFCScope'>
): CodeGenOptions {
  const baseOptions: CodeGenOptions = {
    ...opts,
    filename,
    jit: true,
    // allow overriding ctx.sourceMap with opts
    sourceMap: opts.sourceMap ?? ctx.sourceMap,
    env: ctx.prod ? 'production' : 'development',
    onWarn: msg => warn(`${filename} ${msg}`),
    onError: (msg, extra) => {
      const codeFrame = generateCodeFrame(
        extra?.source || extra?.location?.source || '',
        extra?.location?.start.column,
        extra?.location?.end.column
      )
      const errMessage = `${msg} (error code: ${extra?.code}) in ${filename}
  target message: ${extra?.source}
  target message path: ${extra?.path}

  ${codeFrame}
`
      error(errMessage)
      throw new Error(errMessage)
    }
  }

  if (isCustomBlock(query)) {
    return assign(baseOptions, {
      type: 'sfc' as const,
      locale: query.locale ?? '',
      isGlobal: opts.globalSFCScope || !!query.global
    })
  }

  return assign(baseOptions, {
    type: 'plain' as const,
    isGlobal: false
  })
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

/**
 * The pattern of a folder in `include` also matches other files in it, such as a `README.md` or a
 * `types.d.ts` (#803)
 */
function canHaveMessages(path: string): boolean {
  return supportedFileExtensionsRE.test(path) && !/\.d\.[cm]?ts$/.test(path)
}

/**
 * Compare the paths of two resources. The bundle merges them in this order: the ones in upper folders come first, so that
 * those in subfolders override them, and on the same level the names decide. `globSync()` goes through the files and the
 * folders by name instead, so `admin/en.json` comes before `en.json` (#836)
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

/** The folder where a pattern starts, such as `/src/locales` of `/src/locales/**` */
function getBaseDir(pattern: string): string {
  const parts = pattern.split('/')
  const index = parts.findIndex(part => isDynamicPattern(part))
  return parts.slice(0, index).join('/')
}

/**
 * Find the files, or the folders, that a pattern matches. `tinyglobby` compares their paths from `cwd`, and there
 * `../*\/locales/*.json` does not match `locales/en.json` (#858). So if a pattern starts above the current folder, search
 * from where it starts
 */
function search(
  pattern: string,
  ignore: string[] = [],
  options: { onlyDirectories?: boolean } = {}
): string[] {
  // The default of `cwd` is the folder that was the current one when `tinyglobby` was loaded. `normalize()` would make the
  // drive letter of Windows upper case, but the ids of the bundlers have it as it is in the current folder
  const current = process.cwd().replaceAll('\\', '/')
  let cwd = current
  for (const item of [pattern, ...ignore]) {
    // For `/**`, `getBaseDir()` returns an empty string, so add the slash of the root
    const dir = resolve(getBaseDir(item) + (isAbsolute(item) ? '/' : '')).replaceAll('\\', '/')
    if (isInside(cwd, dir)) cwd = dir
  }
  const fromCwd = (item: string) =>
    cwd === current || isAbsolute(item) ? item : `${escapePath(current)}/${item}`
  return globSync(fromCwd(pattern), {
    ...options,
    cwd,
    ignore: ignore.map(fromCwd),
    expandDirectories: false,
    absolute: true
  })
}

/**
 * Find the folders where the last wildcards of a pattern start, so that new files in them can match it, such as
 * each `locales` folder of `/packages/*\/locales/**`
 */
function findResourceDirs(pattern: string, ignore: string[]): string[] {
  const parts = pattern.split('/').slice(0, -1)
  while (isDynamicPattern(parts.at(-1) ?? '')) parts.pop()
  const dir = parts.join('/')
  if (!isDynamicPattern(dir)) return [normalize(resolve(dir))]
  return search(dir, ignore, { onlyDirectories: true }).map(path => path.replace(/\/$/, ''))
}

/** Find the folders that have a `node_modules` folder in them, of the given ones and those above them */
function findPackageDirs(dirs: Iterable<string>): string[] {
  const all = new Set<string>()
  for (const start of dirs) {
    for (let dir = start; !all.has(dir); dir = dirname(dir)) all.add(dir)
  }
  return [...all].filter(dir => fs.existsSync(resolve(dir, 'node_modules')))
}

/** Add a slash to the end of a normalized path. The root of the file system already has one */
const withSlash = (path: string) => (path.endsWith('/') ? path : `${path}/`)

/** Whether a path is a folder or in it. This needs normalized paths, such as those of `getRealPath()` */
const isInside = (path: string, dir: string) => withSlash(path).startsWith(withSlash(dir))

/**
 * Get the two paths of a folder behind a symbolic link, with a slash at the end, from the two paths of a file
 * in it. The end of these is the same: `/app/locales/en.json` and `/shared/en.json` give `/app/locales/` and
 * `/shared/`
 */
function getLinkedDir(path: string, realPath: string): [string, string] {
  const parts = path.split('/')
  const realParts = realPath.split('/')
  while (parts.at(-1) === realParts.at(-1)) {
    parts.pop()
    realParts.pop()
  }
  return [`${parts.join('/')}/`, `${realParts.join('/')}/`]
}

/** Whether a file has no content yet, or is not there */
const isEmpty = (path: string) => !fs.statSync(path, { throwIfNoEntry: false })?.size

function isSameMap(a: Map<string, string>, b: Map<string, string>): boolean {
  return a.size === b.size && [...a].every(([key, value]) => b.get(key) === value)
}

/** The path that bundlers use as the id of a file. A broken link has none, and is left to the bundler */
function getRealPath(path: string): string {
  try {
    return normalizeResourcePath(fs.realpathSync.native(path))
  } catch {
    return normalizeResourcePath(path)
  }
}

/**
 * Mark the import of a JSON, JSON5 or YAML file that `include` does not match, see `IMPORTED_QUERY`
 *
 * @param source - The source of the import
 * @param isMessages - Whether the import is only used as messages. Otherwise it can be data, such as
 *   `pkg.version`, and is left to the bundler and its other plugins
 * @param importer - The path of the importing file
 * @param filter - Whether `include` matches a file
 */
function markImport(
  source: string,
  isMessages: boolean,
  importer: string,
  filter: (path: string) => boolean
): string {
  // This leaves out paths with a query, or with a webpack loader (`./loader.js!./shared.json`)
  if (!isMessages || !/^\.\.?\/[^?!]*\.(?:json5?|ya?ml)$/.test(source)) return source
  return filter(getRealPath(resolve(dirname(importer), source))) ? source : source + IMPORTED_QUERY
}

/** Whether another loader, such as `yaml-loader`, has made a JS module of a JSON, JSON5 or YAML file */
function isLoaded(code: string, path: string): boolean {
  return /^(?:export default|module\.exports =)\s*[[{(]/m.test(code) && code !== readFile(path)
}

function readFile(path: string): string {
  return fs.readFileSync(path, 'utf-8')
}
