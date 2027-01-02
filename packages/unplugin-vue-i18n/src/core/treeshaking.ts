import { escapePath } from 'tinyglobby'
import { promises as fs } from 'node:fs'
import { isAbsolute, posix, sep } from 'node:path'
import createDebug from 'debug'
import { getBaseDir, RE_EXCLUSION, resolveNamespace, search, warn } from '../utils'
import { createUsedKeysCollector } from './collector'
import { analyzeFile } from './key-analyzer'
import { findResources, RE_RESOURCE_FORMAT } from './resource'

import type { UnpluginOptions } from 'unplugin'
import type { UsedKeys, UsedKeysCollector } from './collector'
import type { ResolvedOptions } from './options'

const debug = createDebug(resolveNamespace('tree-shaking'))

// Type declarations have no code, but can list all keys
const IGNORED_FILES = ['**/node_modules/**', '**/*.d.{ts,mts,cts}']

/**
 * Makes an absolute pattern relative to the current folder, as `tinyglobby` escapes the name of this folder for relative
 * patterns only, such as `/app (1)`
 */
function toRelativePattern(pattern: string): string {
  if (!isAbsolute(pattern)) return pattern
  // On Windows, `path.resolve()` separates the folders with `\`. After a `/`, it is an escape
  const path = pattern.replace(/^[^/]+/, folders => folders.replaceAll('\\', '/'))
  // The pattern can also have the escaped name of the current folder. The right one gives the shorter pattern
  const cwd = process.cwd().replaceAll(sep, '/')
  const [relative] = [cwd, escapePath(cwd)]
    .map(folder => posix.relative(folder, path))
    .sort((a, b) => a.length - b.length)
  // A name that starts with `!` does not leave out files
  return relative.replace(RE_EXCLUSION, '\\!')
}

export function treeShakingPlugin(
  resolvedOptions: ResolvedOptions,
  usedKeys: UsedKeys
): UnpluginOptions {
  let projectRoot = ''
  let isProductionBuild = false

  /** Finds the keys that the source files use. Gives `undefined` if it cannot know them all */
  async function scanSources(): Promise<UsedKeysCollector | undefined> {
    const { treeShaking, include = [], exclude, defaultSFCLang } = resolvedOptions
    const collector = createUsedKeysCollector(treeShaking || {})
    const scanPatterns = treeShaking?.scanPatterns
    const patterns = scanPatterns
      ? [scanPatterns].flat().map(item => item.replace(/[^!].*/, toRelativePattern))
      : ['src/**/*.{vue,ts,js,tsx,jsx}']

    debug('scanning patterns:', patterns)

    // The default pattern is relative to the project, and those of the option to the current folder
    const cwd = scanPatterns ? process.cwd() : projectRoot
    const exclusions = patterns.filter(item => RE_EXCLUSION.test(item)).map(item => item.slice(1))
    const files = new Set<string>()
    for (const pattern of patterns) {
      if (RE_EXCLUSION.test(pattern)) continue
      const ignored = [...exclusions, ...IGNORED_FILES]
      // `**` only goes through the current folder, and the pattern can start above it. There, it can ask for files in
      // `node_modules`, such as `../*/node_modules/ui/src/*.js`
      if (!pattern.includes('node_modules')) {
        ignored.push(...IGNORED_FILES.map(item => posix.join(getBaseDir(pattern), item)))
      }
      for (const file of await search(pattern, ignored, cwd)) files.add(file)
    }

    debug(`found ${files.size} source files to scan`)

    // Without this, all messages would be removed, for example if the sources are not in `src` of the project
    if (files.size === 0) {
      warn(
        `Tree-shaking: no source files found for ${JSON.stringify(patterns)} in ${cwd}. All keys will be preserved.`
      )
      return
    }

    const failed: string[] = []
    const analyze = async (file: string, isLocale = false) => {
      try {
        const content = await fs.readFile(file, 'utf-8')
        analyzeFile(content, file, collector, { isLocale, defaultSFCLang })
      } catch (err) {
        debug(`failed to analyze file: ${file}`, err)
        failed.push(file)
      }
    }
    for (const file of files) await analyze(file)
    // The messages can use others, too: `@:menu.home`
    for (const file of await findResources(include, exclude)) {
      collector.addLocaleFile(file)
      if (RE_RESOURCE_FORMAT.test(file)) await analyze(file, true)
    }
    // The keys of these files are not known
    if (failed.length > 0) {
      warn(
        `Tree-shaking: failed to analyze ${failed.length} file(s), such as ${failed[0]}. All keys will be preserved.`
      )
      return
    }

    const { dynamicFiles } = collector
    debug(
      `scan complete: ${collector.usedKeys.size} possible keys found, dynamic: ${dynamicFiles.size} files`
    )

    if (dynamicFiles.size > 0) {
      const strategy = treeShaking?.dynamicKeyStrategy || 'keep-all'
      const [first] = dynamicFiles
      const detected = `Tree-shaking: dynamic key usage detected in ${dynamicFiles.size} file(s), such as ${first}.`
      if (strategy === 'keep-all') {
        warn(`${detected} All keys will be preserved (dynamicKeyStrategy: keep-all).`)
      } else {
        warn(`${detected} Unused keys will still be removed (dynamicKeyStrategy: ignore).`)
      }
    }

    return collector
  }

  return {
    name: resolveNamespace('tree-shaking'),
    enforce: 'pre',

    vite: {
      configResolved(config) {
        projectRoot = config.root
        isProductionBuild = config.command === 'build' && config.isProduction
      }
    },

    webpack(compiler) {
      projectRoot = compiler.options.context || process.cwd()
      isProductionBuild = compiler.options.mode !== 'development'
    },

    async buildStart() {
      // The sources change in development, so all keys are kept there. A dev server can also start after a build
      usedKeys.scan = isProductionBuild ? scanSources() : undefined
      await usedKeys.scan
    },

    async buildEnd() {
      // Environments can be built at the same time with the same plugins. The locale files are filtered with the last scan
      const collector = await usedKeys.scan
      if (!collector) return

      const { unknownFiles } = collector
      if (unknownFiles.size > 0) {
        const [first] = [...unknownFiles].sort()
        warn(
          `Tree-shaking: cannot tell which messages of ${unknownFiles.size} locale file(s) are used, such as ${first}. All of their keys will be preserved.`
        )
      }

      const diagnostics = collector.getDiagnostics()
      if (diagnostics.totalRemoved > 0) {
        debug(`tree-shaking: removed ${diagnostics.totalRemoved} unused message keys`)
        for (const [file, keys] of diagnostics.byFile) {
          debug(`  ${file}: removed ${keys.length} keys (${keys.join(', ')})`)
        }
      } else {
        debug('tree-shaking: no keys removed')
      }
    }
  }
}
