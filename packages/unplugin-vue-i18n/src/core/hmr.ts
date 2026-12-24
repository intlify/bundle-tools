import { normalize } from 'pathe'
import { parseVueRequest } from '../vue'

/**
 * HMR of locale messages, on the Vite dev server
 *
 * A locale module accepts its own update, and replaces its messages in vue-i18n through the hook that
 * vue-i18n exposes in development (`globalThis.__VUE_I18N_HMR_RUNTIME__`). If they cannot be
 * replaced, the module invalidates itself, and Vite goes on with the modules that import it, as it does
 * without HMR. In most cases this reloads the page.
 */

/** The id of `HMR_CLIENT_CODE`, which only the code that this plugin generates imports */
export const INTLIFY_HMR_IMPORT_ID = '@intlify/unplugin-vue-i18n/hmr'

/**
 * The resolved id of `HMR_CLIENT_CODE`. It has to start with `\0`: with `server.fs.strict: 'extended'`, Vite 8.4 and
 * later refuse other ids unless Vite itself has analyzed the import, which it does not do for `.json` modules
 */
export const RESOLVED_HMR_ID = `\0${INTLIFY_HMR_IMPORT_ID}`

/**
 * The query of the locale files that the `messages` bundle imports. The bundle has its own modules of them, as it
 * inlines them without HMR. So it does not matter how the app imports the same files, or whether the real path of a
 * linked file is in `include`
 */
const BUNDLED_QUERY = '?intlify-messages'
const RE_BUNDLED_QUERY = /[?&]intlify-messages\b/

export function isBundledResource(id: string): boolean {
  return RE_BUNDLED_QUERY.test(id)
}

/** The parts of Vite's plugin context that are used here. Vite 6 and later have `environment` */
export interface ViteHookContext {
  environment?: {
    config: { base: string; consumer?: 'client' | 'server' }
    moduleGraph?: {
      getModuleById: (id: string) => { url: string; isSelfAccepting?: boolean } | undefined
    }
  }
  resolve?: (source: string, importer: string) => Promise<{ id: string } | null>
}

/** The part of the AST of a JS / TS module that is used here */
interface ModuleAst {
  body: { type: string; source?: { value: string } | null }[]
}

/** Whether modules are transformed for the page, not for SSR */
export function isClient({ environment }: ViteHookContext): boolean {
  return environment?.config.consumer === 'client'
}

/** The code that replaces the messages of the locale modules and the `messages` bundles on the page */
export const HMR_CLIENT_CODE = `
// the version of the hook of vue-i18n that this code uses
const HOOK_VERSION = 1

// what the modules of each locale file export, by the path of the file, with the query if the \`messages\` bundle imports
// them. A file can have several modules on the page, as Vite can load it again, under another URL, for a module that is
// updated and imports it
const resources = new Map()
// the paths of the files that each locale file and <i18n> block imports, by the id of the importing module. Only the
// bundled dev server sets this
const imports = new Map()
// functions that merge the new messages of a locale file into a \`messages\` bundle, and return each locale
// before and after it
const bundles = new Set()

export function addResource(path, resource) {
  resources.set(path, [...(resources.get(path) || []), resource])
}

export function setImports(id, paths) {
  imports.set(id, paths)
}

export function addBundle(update) {
  bundles.add(update)
  return () => bundles.delete(update)
}

// Replace \`prev\` with \`next\` in every composer that holds it as is. Returns how many locales are replaced, or
// -1 if vue-i18n refuses to, as the page would keep old messages, such as in a copy that vue-i18n made.
//
// The hook returns 0 both when it refuses and when no composer holds \`prev\`. To tell them apart, hold \`prev\`
// here as a composer does (\`held\`). vue-i18n then also remembers the replacement in the latter case, and gives
// \`next\` to the components that are mounted later with \`prev\`.
function replace(hook, prev, next, held) {
  const unregister = hook.register({ messages: { value: held }, setLocaleMessage() {} })
  const count = hook.replaceLocaleMessages(prev, next)
  unregister()
  return count - 1
}

// Replace the messages of the locale file at \`path\` with \`next\`. Returns the reason if the update has to go on to
// the modules that import the file, which reloads the page unless they accept it
export function replaceMessages(path, next) {
  const prevs = resources.get(path).filter(prev => prev !== next)
  resources.set(path, [next])
  // This update is already done. Vite sends it again if the update of a file that this one imports goes on to here
  if (prevs.length === 0) return

  const hook = globalThis.__VUE_I18N_HMR_RUNTIME__
  if (!hook) return 'vue-i18n has no HMR hook on this page (11.6.0 or later has it)'
  if (hook.version !== HOOK_VERSION) return 'the HMR hook of vue-i18n has another version'
  if ([...imports.values()].flat().includes(path)) return 'another locale file or an <i18n> block imports the messages'

  const reason = 'the messages are not used as is, but merged or copied'
  let replaced = 0
  // composers that hold the messages of the file
  for (const prev of prevs) {
    const count = replace(hook, prev, next, { '': prev })
    if (count < 0) return reason
    replaced += count
  }
  // composers that hold a locale of a bundle, into which the file is merged
  for (const update of bundles) {
    for (const [prev, merged] of update(prevs, next)) {
      const count = replace(hook, prev, merged, prev)
      if (count < 1) return reason
      replaced += count
    }
  }
  return replaced === 0 ? reason : undefined
}
`

/**
 * The HMR code of a locale module, whose code ends with `export default resource`
 *
 * @param id - The id of the module
 */
export function genResourceHmrCode({ environment }: ViteHookContext, id: string): string {
  const path = JSON.stringify(toPath(id) + (isBundledResource(id) ? BUNDLED_QUERY : ''))
  let hmrId = INTLIFY_HMR_IMPORT_ID
  let hotContext = ''

  // Vite skips its import analysis for `.json` modules, so do here what it does for the other modules: resolve
  // the import, create `import.meta.hot`, and mark the module as accepting its own update in the module graph.
  // The bundled dev server has no module graph, and needs none of this
  const mod = /\.json$/.test(toPath(id)) ? environment?.moduleGraph?.getModuleById(id) : undefined
  if (environment && mod) {
    const { base } = environment.config
    hmrId = `${base}@id/${RESOLVED_HMR_ID.replace('\0', '__x00__')}`
    hotContext = `import { createHotContext as __intlifyCreateHotContext } from ${JSON.stringify(`${base}@vite/client`)}
import.meta.hot = __intlifyCreateHotContext(${JSON.stringify(mod.url)})
`
    mod.isSelfAccepting = true
  }

  return `
import { addResource as __intlifyAddResource, replaceMessages as __intlifyReplaceMessages } from ${JSON.stringify(hmrId)}
${hotContext}__intlifyAddResource(${path}, resource)
if (import.meta.hot) {
  import.meta.hot.accept(mod => {
    if (!mod) return
    const reason = __intlifyReplaceMessages(${path}, mod.default)
    if (reason) import.meta.hot.invalidate('[unplugin-vue-i18n] ' + reason)
  })
}
`
}

/**
 * The HMR code of a locale module or an `<i18n>` block that can import other files, for the bundled dev server, which
 * does not call `hotUpdate`. If the module imports a locale file, that file cannot accept its own update, as this
 * module also has its messages
 *
 * @param id - The id of the module
 * @param lang - The format of the module. Only JS and TS can import
 * @param ast - The AST that the generator of JS / TS returns. It has no imports that are only for types, as the types
 *   are already removed
 */
export async function genImportsHmrCode(
  context: ViteHookContext,
  id: string,
  lang: string,
  ast: unknown
): Promise<string> {
  if (!/\.?[cm]?[jt]s$/.test(lang)) return ''
  const specifiers = (ast as ModuleAst).body.flatMap(({ type, source }) =>
    type === 'ImportDeclaration' && source ? [source.value] : []
  )
  // Vite reports the imports that it cannot resolve
  const resolved = await Promise.all(
    specifiers.map(specifier => context.resolve?.(specifier, id).catch(() => null))
  )
  const paths = resolved.flatMap(module => (module ? [toPath(module.id)] : []))
  const setImports = (paths: string[]) =>
    `__intlifySetImports(${JSON.stringify(id)}, ${JSON.stringify(paths)})`
  // also without imports, as the module can have had some before an update. `prune` is called when nothing on the
  // page imports the module any longer
  return `
import { setImports as __intlifySetImports } from ${JSON.stringify(INTLIFY_HMR_IMPORT_ID)}
${setImports(paths)}
if (import.meta.hot) {
  import.meta.hot.prune(() => ${setImports([])})
}
`
}

/** A module in the module graph of an environment of the Vite dev server */
export interface ModuleNode {
  id: string | null
  importers: Set<ModuleNode>
  isSelfAccepting?: boolean
}

/**
 * The locale files and `<i18n>` blocks that have to be updated with the changed modules.
 *
 * From a changed module, Vite goes on to the modules that import it, up to those that accept the update, such as
 * components. A locale file accepts it, too, but other locale files and `<i18n>` blocks that import the file also have
 * its messages. So go on from a locale file here
 *
 * @param modules - The changed modules
 * @param locales - The ids of the locale files and `<i18n>` blocks that the page has loaded
 */
export function findLocales(
  modules: ModuleNode[],
  locales: ReadonlySet<string | null>
): ModuleNode[] {
  const visited = new Set(modules)
  // this also visits the modules that are added meanwhile
  for (const { id, importers, isSelfAccepting } of visited) {
    if (isSelfAccepting && !locales.has(id)) continue
    importers.forEach(importer => visited.add(importer))
  }
  // Vite reloads the page for a module that nothing imports any longer
  return [...visited].filter(({ id, importers }) => locales.has(id) && importers.size > 0)
}

/**
 * Whether a JS / TS locale file has other exports than the default one. Such a file cannot accept its own update, as only
 * the messages of the default export can be replaced on the page
 */
export function hasOtherExports(ast: unknown): boolean {
  return (ast as ModuleAst).body.some(({ type }) => /^Export(?:Named|All)Declaration$/.test(type))
}

function toPath(id: string): string {
  return normalize(parseVueRequest(id).filename)
}

/**
 * The `messages` bundle on the dev server, which needs `mergeDeep()` before it. It imports the locale files rather than
 * inlining them. When one of them changes, it merges only the locale of that file again
 *
 * @param resources - The locale and the path of each locale file
 * @param client - Whether the bundle is for the page, not for SSR
 */
export function genBundleCode(
  resources: [locale: string, path: string][],
  client: boolean
): string {
  const imports = resources.map(
    ([, path], i) => `import resource${i} from ${JSON.stringify(path + BUNDLED_QUERY)};`
  )
  const sources = resources.map(([locale], i) => `[${JSON.stringify(locale)}, resource${i}]`)
  return `${imports.join('\n')}

const sources = [
  ${sources.join(',\n  ')}
];

const merge = (sources) => mergeDeep({}, ...sources.map(([locale, resource]) => ({ [locale]: resource })));

const merged = merge(sources);
${client ? BUNDLE_HMR_CODE : '\nexport default merged;\n'}`
}

const BUNDLE_HMR_CODE = `
import { addBundle } from ${JSON.stringify(INTLIFY_HMR_IMPORT_ID)}

// vue-i18n v11 keeps this object, and sets the messages of a locale in it. So \`merged\` is not exported, to know what
// is still from this bundle
let messages = { ...merged };

export { messages as default };

if (import.meta.hot) {
  import.meta.hot.dispose(addBundle((prevs, resource) => {
    const changed = sources.filter(source => prevs.includes(source[1]));
    changed.forEach(source => { source[1] = resource; });
    return [...new Set(changed.map(source => source[0]))].map(locale => {
      const prev = { [locale]: merged[locale] };
      const next = merge(sources.filter(source => source[0] === locale));
      Object.assign(merged, next);
      messages = { ...messages, ...next };
      return [prev, next];
    });
  }));
}
`
