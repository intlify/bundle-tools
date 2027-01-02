import type { TreeShakingOptions } from '../types'

export interface UsedKeysCollector {
  readonly usedKeys: Set<string>
  /** The source files with a key that is only known when the app runs */
  readonly dynamicFiles: Set<string>
  readonly safelistPatterns: string[]
  readonly removedKeys: Map<string, string[]>
  /**
   * The scan of the source files, which gives whether it knows the keys in use. All keys are kept without a scan, and
   * if it does not know them
   */
  scan?: Promise<boolean>

  /** Adds a string that can be a key, or the start of one */
  addKey(key: string): void
  /** Adds a key whose messages are all used, as with `tm()`. If it is not known, each string can be this key */
  addTree(key: string | undefined): void
  /**
   * Adds a string that is put together
   *
   * @param parts - The parts of the string, with `undefined` for those that are not known: `['error.', undefined]`
   * @param isKey - Whether this is a key for sure. If not, it is only taken if it starts with a known text, as it would
   *   match too many keys
   */
  addPattern(parts: (string | undefined)[], isKey?: boolean): void
  markDynamic(file: string): void
  shouldKeepKey(keyPath: string): boolean
  reportRemoved(filename: string, keyPath: string): void
  getDiagnostics(): { totalRemoved: number; byFile: Map<string, string[]> }
}

// stands for a part of a key that is not known
const UNKNOWN = '\0'

// A longer string, such as the path of an SVG image, is no key with an index
const MAX_KEY_LENGTH = 1000

const escapeRegExp = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')

/** Converts a glob pattern. `**` matches any characters including dots, and `*` any characters except dots */
function toSafelistRegExp(pattern: string): RegExp {
  const source = escapeRegExp(pattern).replace(/\\\*(\\\*)?/g, (_, second) =>
    second ? '.*' : '[^.]*'
  )
  return new RegExp(`^${source}$`, 's')
}

/** Gives a key the form that the messages have: `list[0].title` is `list.0.title`, and `nav["home"]` is `nav.home` */
function normalizeKey(key: string): string {
  return key.includes('[') && key.length <= MAX_KEY_LENGTH
    ? key.replace(
        /\[(?:(\d+|\0)|(["'])(.*?)\2)\]/g,
        (_, index, _quote, name) => `.${index ?? name}`
      )
    : key
}

/** Gets the keys of the arrays that a key can be in: `a.0.b.1` is in `a` and in `a.0.b` */
function getArrayKeys(key: string): string[] {
  if (key.length > MAX_KEY_LENGTH) return []
  return [...key.matchAll(/\.(?:\d+|\0)(?=\.|$)/g)].map(({ index }) => key.slice(0, index))
}

export function createUsedKeysCollector(options: TreeShakingOptions): UsedKeysCollector {
  const usedKeys = new Set<string>()
  const usedTrees = new Set<string>()
  let hasUnknownTree = false
  // the keys that are put together, by the text that they start with
  const patterns = new Map<string, Map<string, RegExp>>()
  const dynamicFiles = new Set<string>()
  const safelistPatterns = options.safelist || []
  const safelist = safelistPatterns.map(toSafelistRegExp)
  const dynamicKeyStrategy = options.dynamicKeyStrategy || 'keep-all'
  const removedKeys = new Map<string, string[]>()
  // the answers of `shouldKeepKey()`, as the locales have the same keys
  const answers = new Map<string, boolean>()

  function setPattern(key: string, suffix = ''): void {
    const texts = key.split(UNKNOWN)
    const sameStart = patterns.get(texts[0]) ?? new Map<string, RegExp>()
    patterns.set(texts[0], sameStart)
    sameStart.set(key, new RegExp(`^${texts.map(escapeRegExp).join('.*')}${suffix}$`, 's'))
  }

  /** Whether a key above this one is used in a way that can give all keys below it */
  function isBelowUsedKey(keyPath: string): boolean {
    for (let end = keyPath.lastIndexOf('.'); end > 0; end = keyPath.lastIndexOf('.', end - 1)) {
      const parent = keyPath.slice(0, end)
      if (
        usedTrees.has(parent) ||
        // with `const prefix = 'pages.home'`, `${prefix}.${name}` can be any key below it. A single word is often used
        // for other things
        (usedKeys.has(parent) && (hasUnknownTree || parent.includes('.'))) ||
        // the same for `${prefix}${name}` with `const prefix = 'home.'`
        usedKeys.has(`${parent}.`)
      ) {
        return true
      }
    }
    return false
  }

  function matchesPattern(keyPath: string): boolean {
    for (let end = 0; end <= keyPath.length; end++) {
      for (const pattern of patterns.get(keyPath.slice(0, end))?.values() ?? []) {
        if (pattern.test(keyPath)) return true
      }
    }
    return false
  }

  // an array is one message, so a pattern for its items keeps it
  const isInSafelist = (keyPath: string) =>
    safelist.some(pattern => pattern.test(keyPath) || pattern.test(`${keyPath}.0`))

  return {
    usedKeys,
    dynamicFiles,
    safelistPatterns,
    removedKeys,

    addKey(key: string) {
      const path = normalizeKey(key)
      for (const used of [key, path, ...getArrayKeys(path)]) usedKeys.add(used)
      answers.clear()
    },

    addTree(key: string | undefined) {
      if (key === undefined) {
        hasUnknownTree = true
      } else {
        usedTrees.add(key)
        this.addKey(key)
      }
      answers.clear()
    },

    addPattern(parts: (string | undefined)[], isKey = false) {
      const text = parts.map(part => part ?? UNKNOWN).join('')
      const key = text.replace(/\0+/g, UNKNOWN)
      // `${page}.${name}` can be any key
      const isSpecific = (key: string) =>
        isKey ? /[^\0\s.]/.test(key) : key.split(UNKNOWN)[0].length > 1

      for (const form of [key, normalizeKey(key)]) {
        // with the keys below it, as `tm()` can take it, too
        if (isSpecific(form)) setPattern(form, '(?:\\..*)?')
        // each unknown part can be the index of an array
        for (const array of getArrayKeys(form)) if (isSpecific(array)) setPattern(array)
      }
      answers.clear()
    },

    markDynamic(file: string) {
      dynamicFiles.add(file)
    },

    shouldKeepKey(keyPath: string): boolean {
      // If dynamic keys detected and strategy is keep-all, keep everything
      if (dynamicFiles.size > 0 && dynamicKeyStrategy === 'keep-all') {
        return true
      }

      let answer = answers.get(keyPath)
      if (answer === undefined) {
        answer =
          usedKeys.has(keyPath) ||
          isBelowUsedKey(keyPath) ||
          matchesPattern(keyPath) ||
          isInSafelist(keyPath)
        answers.set(keyPath, answer)
      }
      return answer
    },

    reportRemoved(filename: string, keyPath: string) {
      const existing = removedKeys.get(filename)
      if (existing) {
        existing.push(keyPath)
      } else {
        removedKeys.set(filename, [keyPath])
      }
    },

    getDiagnostics() {
      let totalRemoved = 0
      for (const keys of removedKeys.values()) {
        totalRemoved += keys.length
      }
      return { totalRemoved, byFile: removedKeys }
    }
  }
}
