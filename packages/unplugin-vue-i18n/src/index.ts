import createDebug from 'debug'
import { createUnplugin } from 'unplugin'
import { directivePlugin, resolveOptions, resourcePlugin, treeShakingPlugin } from './core'
import { raiseError, resolveNamespace, warn } from './utils'

import type { UnpluginFactory, UnpluginInstance } from 'unplugin'
import type { UsedKeys } from './core'
import type { PluginOptions } from './types'

const debug = createDebug(resolveNamespace('root'))

export * from './types'

export const unpluginFactory: UnpluginFactory<PluginOptions | undefined> = (options = {}, meta) => {
  debug('meta framework', meta.framework)
  // check bundler type
  if (!['vite', 'webpack'].includes(meta.framework)) {
    raiseError(`This plugin is supported 'vite' and 'webpack' only`)
  }

  if (options.hmr && meta.framework !== 'vite') {
    warn('`hmr` option works on Vite only')
  }

  debug('plugin options (resolving):', options)
  const resolvedOptions = resolveOptions(options)
  debug('plugin options (resolved):', resolvedOptions)

  // What the tree-shaking plugin finds, for the one of the locale files
  const usedKeys: UsedKeys = {}
  const plugins = []

  // Tree-shaking plugin runs first to collect used keys before locale files are processed
  if (resolvedOptions.treeShaking) {
    plugins.push(treeShakingPlugin(resolvedOptions, usedKeys))
  }

  plugins.push(resourcePlugin(resolvedOptions, meta, usedKeys))

  if (resolvedOptions.optimizeTranslationDirective) {
    if (meta.framework === 'webpack') {
      raiseError(
        `The 'optimizeTranslationDirective' option still is not supported for webpack.\n` +
          `We are waiting for your Pull Request 🙂.`
      )
    }
    plugins.push(directivePlugin(resolvedOptions))
  }

  return plugins
}

export const unplugin: UnpluginInstance<PluginOptions | undefined, boolean> =
  /* #__PURE__ */ createUnplugin(unpluginFactory)

/** @alias */
export default unplugin
