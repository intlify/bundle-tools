import type { TreeShakingOptions } from '../types'

export interface UsedKeysCollector {
  readonly usedKeys: Set<string>
  /** The files with a key that is only known when the app runs */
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

/** Stands for a part of a string that is not known */
export const UNKNOWN = '\0'

/** Gets the text of a string that is put together, with `UNKNOWN` for the parts that are `undefined` */
export const joinParts = (parts: (string | undefined)[]): string =>
  parts.map(part => part ?? UNKNOWN).join('')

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
    ? key
        .replace(
          /\[(?:(true|false|-?[\d.]+|\0)|(["'])(.*?)\2)\]/g,
          (_, index, _quote, name) => `.${index ?? name}`
        )
        .replace(/^\./, '')
    : key
}

interface KeyPattern {
  /** The known texts of a string that is put together, in their order. There can be anything between them */
  texts: string[]
  /** Whether the keys below the ones that match are used, too */
  withKeysBelow: boolean
}

/** Whether a key that has the first text of a pattern matches the other ones, too */
function matchesPattern(key: string, { texts, withKeysBelow }: KeyPattern): boolean {
  // the key of an array is known as a whole
  if (texts.length === 1) return key === texts[0]

  const last = texts.at(-1)!
  let position = texts[0].length
  for (const text of texts.slice(1, -1)) {
    const index = key.indexOf(text, position)
    if (index === -1) return false
    position = index + text.length
  }
  return (
    (key.endsWith(last) && key.length - last.length >= position) ||
    (withKeysBelow && key.includes(`${last}.`, position))
  )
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
  const patterns = new Map<string, Map<string, KeyPattern>>()
  const dynamicFiles = new Set<string>()
  const safelistPatterns = options.safelist || []
  const safelist = safelistPatterns.map(toSafelistRegExp)
  const dynamicKeyStrategy = options.dynamicKeyStrategy || 'keep-all'
  const removedKeys = new Map<string, string[]>()
  // the answers of `shouldKeepKey()`, as the locales have the same keys
  const answers = new Map<string, boolean>()

  function setPattern(key: string, withKeysBelow: boolean): void {
    const texts = key.split(UNKNOWN)
    const sameStart = patterns.get(texts[0]) ?? new Map<string, KeyPattern>()
    patterns.set(texts[0], sameStart)
    if (withKeysBelow || !sameStart.has(key)) sameStart.set(key, { texts, withKeysBelow })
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

  function matchesAnyPattern(keyPath: string): boolean {
    for (let end = 0; end <= keyPath.length; end++) {
      for (const pattern of patterns.get(keyPath.slice(0, end))?.values() ?? []) {
        if (matchesPattern(keyPath, pattern)) return true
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
      const key = joinParts(parts).replace(/\0+/g, UNKNOWN)
      // `${page}.${name}` can be any key
      const isSpecific = (key: string) =>
        isKey ? /[^\0\s.]/.test(key) : key.split(UNKNOWN)[0].length > 1

      for (const form of [key, normalizeKey(key)]) {
        // with the keys below it, as `tm()` can take it, too
        if (isSpecific(form)) setPattern(form, true)
        // each unknown part can be the index of an array
        for (const array of getArrayKeys(form)) if (isSpecific(array)) setPattern(array, false)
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
          matchesAnyPattern(keyPath) ||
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
