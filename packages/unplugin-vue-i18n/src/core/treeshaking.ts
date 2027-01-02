import { escapePath, glob } from 'tinyglobby'
import { promises as fs } from 'node:fs'
import { isAbsolute, posix, sep } from 'node:path'
import createDebug from 'debug'
import { resolveNamespace } from '../utils'
import { warn } from '../utils/log'
import { analyzeFile, analyzeLinks } from './key-analyzer'
import { findResources, RE_RESOURCE_FORMAT } from './resource'

import type { UnpluginOptions } from 'unplugin'
import type { UsedKeysCollector } from './collector'
import type { ResolvedOptions } from './options'

const debug = createDebug(resolveNamespace('tree-shaking'))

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
  return relative.replace(/^!(?!\()/, '\\!')
}

export function treeShakingPlugin(
  resolvedOptions: ResolvedOptions,
  collector: UsedKeysCollector
): UnpluginOptions {
  let projectRoot = ''
  let isProductionBuild = false

  /** Finds the keys that the source files use. Gives `false` if it cannot know them all */
  async function scanSources(): Promise<boolean> {
    const treeShaking = resolvedOptions.treeShaking
    const scanPatterns = treeShaking?.scanPatterns
    // A pattern that starts with `!` leaves out files
    const patterns = scanPatterns
      ? [scanPatterns].flat().map(item => item.replace(/[^!].*/, toRelativePattern))
      : ['src/**/*.{vue,ts,js,tsx,jsx}']

    debug('scanning patterns:', patterns)

    // The default pattern is relative to the project. For the option, pass the current folder, as tinyglobby
    // 0.2.16 takes its default `cwd` on import
    const cwd = scanPatterns ? process.cwd() : projectRoot
    const files = await glob(patterns, {
      cwd,
      // Type declarations have no code, but can list all keys
      ignore: ['**/node_modules/**', '**/*.d.{ts,mts,cts}'],
      expandDirectories: false,
      absolute: true
    })

    debug(`found ${files.length} source files to scan`)

    // Without this, all messages would be removed, for example if the sources are not in `src` of the project
    if (files.length === 0) {
      warn(
        `Tree-shaking: no source files found for ${JSON.stringify(patterns)} in ${cwd}. All keys will be preserved.`
      )
      return false
    }

    const failed: string[] = []
    const analyze = async (file: string, analyzeContent: typeof analyzeFile) => {
      try {
        analyzeContent(await fs.readFile(file, 'utf-8'), file, collector)
      } catch (err) {
        debug(`failed to analyze file: ${file}`, err)
        failed.push(file)
      }
    }
    for (const file of files) await analyze(file, analyzeFile)
    // The messages can use others, too: `@:menu.home`
    const { include = [], exclude } = resolvedOptions
    for (const file of await findResources(include, exclude)) {
      if (RE_RESOURCE_FORMAT.test(file)) await analyze(file, analyzeLinks)
    }
    // The keys of these files are not known
    if (failed.length > 0) {
      warn(
        `Tree-shaking: failed to analyze ${failed.length} file(s), such as ${failed[0]}. All keys will be preserved.`
      )
      return false
    }

    const { usedKeys, dynamicFiles } = collector
    debug(
      `scan complete: ${usedKeys.size} possible keys found, dynamic: ${dynamicFiles.size} files`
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

    return true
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
      collector.scan = isProductionBuild ? scanSources() : undefined
      await collector.scan
    },

    buildEnd() {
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
