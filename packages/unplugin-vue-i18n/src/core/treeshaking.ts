import { glob } from 'tinyglobby'
import { promises as fs } from 'node:fs'
import { isAbsolute, posix, sep } from 'node:path'
import createDebug from 'debug'
import { resolveNamespace } from '../utils'
import { warn } from '../utils/log'
import { analyzeFile } from './key-analyzer'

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
  // A name that starts with `!` does not leave out files
  return posix.relative(process.cwd().replaceAll(sep, '/'), path).replace(/^!(?!\()/, '\\!')
}

export function treeShakingPlugin(
  resolvedOptions: ResolvedOptions,
  collector: UsedKeysCollector
): UnpluginOptions {
  let projectRoot = ''

  return {
    name: resolveNamespace('tree-shaking'),
    enforce: 'pre',

    vite: {
      configResolved(config) {
        projectRoot = config.root
      }
    },

    webpack(compiler) {
      projectRoot = compiler.options.context || process.cwd()
    },

    async buildStart() {
      const treeShaking = resolvedOptions.treeShaking
      const scanPatterns = treeShaking?.scanPatterns
      // A pattern that starts with `!` leaves out files
      const patterns = scanPatterns
        ? [scanPatterns].flat().map(item => item.replace(/[^!].*/, toRelativePattern))
        : ['src/**/*.{vue,ts,js,tsx,jsx}']

      debug('scanning patterns:', patterns)

      const files = await glob(patterns, {
        // The default pattern is relative to the project. For the option, pass the current folder, as tinyglobby
        // 0.2.16 takes its default `cwd` on import
        cwd: scanPatterns ? process.cwd() : projectRoot,
        ignore: ['**/node_modules/**'],
        expandDirectories: false,
        absolute: true
      })

      debug(`found ${files.length} source files to scan`)

      for (const file of files) {
        try {
          const content = await fs.readFile(file, 'utf-8')
          await analyzeFile(content, file, collector)
        } catch (err) {
          debug(`failed to analyze file: ${file}`, err)
        }
      }

      debug(
        `scan complete: ${collector.usedKeys.size} used keys found, dynamic: ${collector.dynamicKeysDetected}`
      )

      if (collector.dynamicKeysDetected) {
        const strategy = treeShaking?.dynamicKeyStrategy || 'keep-all'
        if (strategy === 'keep-all') {
          warn(
            'Tree-shaking: dynamic key usage detected. All keys will be preserved (dynamicKeyStrategy: keep-all).'
          )
        } else {
          warn(
            'Tree-shaking: dynamic key usage detected. Unused keys will still be removed (dynamicKeyStrategy: ignore).'
          )
        }
      }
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
