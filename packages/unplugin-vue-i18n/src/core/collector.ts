import { relative } from 'node:path'

import type { TreeShakingOptions } from '../types'

export interface UsedKeysCollector {
  readonly usedKeys: Set<string>
  /** The files with a key that is only known when the app runs */
  readonly dynamicFiles: Set<string>
  /** The locale files that keep all their messages, as it is not known which ones are used */
  readonly unknownFiles: Set<string>
  readonly safelistPatterns: string[]
  readonly removedKeys: Map<string, string[]>
  /**
   * Adds a string that can be a key, or the start of one
   *
   * @param isKey - Whether this is a key for sure
   */
  addKey(key: string, isKey?: boolean): void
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
  /** Adds the path of a locale file. Its names can be the ones that the app puts before the messages of the file */
  addLocaleFile(file: string): void
  /**
   * Creates the filter for the messages of a locale file
   *
   * The code of the app puts the files together, so the path of a message in its file is not always the key. `save` of
   * `en/common.json` can be `common.save`, and `en.home` of a file with all locales can be `home`. What is before the path
   * is called a namespace here. A message is kept if a key in use ends with its path, whatever the namespace is. But with
   * `tm('common')` or `common.${name}`, each message can be one of `common`, so this name must be in the path of the file.
   * All messages of a file are kept if it is not clear what it is for.
   */
  createFilter(file: string, messages: object): (keyPath: string) => boolean
  reportRemoved(filename: string, keyPath: string): void
  getDiagnostics(): { totalRemoved: number; byFile: Map<string, string[]> }
}

/** The keys in use. Each build looks for them again, as the sources can change in watch mode */
export interface UsedKeys {
  /** Gives the keys, or `undefined` if they are not all known. All messages are kept then, and without a scan */
  scan?: Promise<UsedKeysCollector | undefined>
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

/** Whether a value has messages in it. An array is one message */
const isGroup = (value: unknown): value is object =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Gets the keys of all messages */
function getPaths(messages: object, parent = ''): string[] {
  return Object.entries(messages).flatMap(([name, value]) =>
    isGroup(value) ? getPaths(value, `${parent}${name}.`) : `${parent}${name}`
  )
}

/** Gets a path without its first name: `home.title` of `en.home.title` */
const getRest = (path: string) => path.replace(/^[^.]*\.?/, '')

/** Gets what is before each dot of a key, and what is after it */
function* splitKey(key: string): Generator<[start: string, end: string]> {
  if (key.length > MAX_KEY_LENGTH) return
  for (let dot = key.indexOf('.'); dot !== -1; dot = key.indexOf('.', dot + 1)) {
    yield [key.slice(0, dot), key.slice(dot + 1)]
  }
}

/** Gets a key and the groups that it is in: `menu`, `menu.file` and `menu.file.open` */
const getNodes = (key: string) => [...splitKey(key)].map(([start]) => start).concat(key)

/** Gets the names of a key before the first one that is not known, also in `safelist`: `status` of `status.${status}` */
const getKnownStart = (key: string) => key.replace(/(?:^|\.)[^\0*.]*[\0*].*$/s, '')

/** Gives the same name for `userProfile`, `user-profile` and `user_profile` */
const simplifyName = (name: string) => name.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase()

/** Gets the simplified names of a namespace that are known */
const getNames = (namespace: string) =>
  namespace
    .split('.')
    .filter(name => !/[\0*]/.test(name))
    .map(simplifyName)

/** Gets the simplified names of a file and its folders, also together: `user/profile.json` can be `userProfile` */
function getFileNames(file: string): Set<string> {
  // the folders above the project are not the same on each computer
  const path = relative(process.cwd(), file)
  const names = path.replace(/\.\w+$/, '').split(/[\\/.]+/)
  const together = names.flatMap((_, start) =>
    names.slice(start).map((_, index) => names.slice(start, start + index + 1).join(''))
  )
  return new Set(together.map(simplifyName).filter(Boolean))
}

/** Whether the path of a file has all names of a namespace */
function isInPath(namespace: string, fileNames: Set<string>): boolean {
  const names = getNames(namespace)
  return names.every(name => fileNames.has(name)) || fileNames.has(names.join(''))
}

/** Matches the names that look like locales, such as `en` and `pt-BR` */
const RE_LOCALE = /^[a-z]{2}(?:[-_][a-z\d]+)*$/i

/** Matches the names before a message, also with `UNKNOWN`, but not the start of a path or of a sentence */
const RE_NAMESPACE = /^[\0\p{L}\p{M}\p{N}_$-]+(?:\.[\0\p{L}\p{M}\p{N}_$-]+)*$/u

/** Whether the messages look like the ones of all locales: `{ "en": { ... }, "pt-BR": { ... } }` */
const hasLocaleNames = (messages: object) =>
  Object.entries(messages).every(([name, value]) => RE_LOCALE.test(name) && isGroup(value))

function addTo(map: Map<string, Set<string>>, key: string, value: string): void {
  const values = map.get(key)
  if (values) values.add(value)
  else map.set(key, new Set([value]))
}

interface Namespaces {
  /** What is after a namespace in the keys in use: `file.open` and `open` of `menu.file.open` */
  ends: Set<string>
  /** The namespaces by these ends, for the messages that are used for sure. It is `''` if the end is the whole key */
  byEnd: Map<string, Set<string>>
  /** The same for groups with more than one message in use: `home` by `features` for `tm('home.features')` */
  byGroup: Map<string, Set<string>>
  /** The namespaces by their simplified last name, and by all names together */
  byName: Map<string, Set<string>>
  /** The namespaces of the keys that are used for sure */
  certain: Set<string>
  /** The namespaces that are only a word in the sources. With `tm(name)`, each word can be one */
  words: Set<string>
  /** Whether the path of a file has the name of each namespace whose messages can all be used */
  haveFiles: boolean
  /** The names that are in the paths of all locale files, such as `locales`. They do not tell what a file is for */
  shared: Set<string>
  /** Gets the namespaces before a path in the strings that are put together: `app` for `http_404` with `app.http_${code}` */
  getOpen: (path: string) => string[]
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
  // the names in the path of each locale file
  const localeFiles: Set<string>[] = []
  // the keys that are put together, by the text that they start with
  const patterns = new Map<string, Map<string, KeyPattern>>()
  const dynamicFiles = new Set<string>()
  const unknownFiles = new Set<string>()
  const safelistPatterns = options.safelist || []
  const certainKeys = new Set(safelistPatterns.filter(pattern => !pattern.includes('*')))
  const safelist = safelistPatterns.map(toSafelistRegExp)
  // the keys that stand for more than one message, for sure
  const openKeys = new Set(safelistPatterns.filter(pattern => pattern.includes('*')))
  const dynamicKeyStrategy = options.dynamicKeyStrategy || 'keep-all'
  const removedKeys = new Map<string, string[]>()
  // the answers of `shouldKeepKey()`, as the locales have the same keys
  const answers = new Map<string, boolean>()
  let namespaces: Namespaces | undefined

  function reset(): void {
    answers.clear()
    namespaces = undefined
  }

  const keepsAllKeys = () => dynamicFiles.size > 0 && dynamicKeyStrategy === 'keep-all'

  function findNamespaces(): Namespaces {
    const ends = new Set<string>()
    const byEnd = new Map<string, Set<string>>()
    const byGroup = new Map<string, Set<string>>()
    const byName = new Map<string, Set<string>>()
    const certain = new Set<string>()
    const words = new Set<string>()

    const addNamespace = (namespace: string, isCertain: boolean): boolean => {
      if (isCertain) certain.add(namespace)
      else if (!RE_NAMESPACE.test(namespace)) return false
      const names = getNames(namespace)
      for (const name of [names.at(-1), names.join('')]) if (name) addTo(byName, name, namespace)
      return true
    }

    for (const key of new Set([...usedKeys, ...certainKeys])) {
      const isCertain = certainKeys.has(key)
      for (const [start, end] of splitKey(key)) {
        if (!addNamespace(start, isCertain)) break
        ends.add(end)
        if (isCertain) addTo(byEnd, end, start)
      }
      // a single word can also be the key of a component that has its own messages
      if (isCertain && key.includes('.')) addTo(byEnd, key, '')
      // see `isBelowUsedKey()`. Nothing is below the key of a single message
      if (usedTrees.has(key)) addNamespace(key, true)
      else if (!isCertain && key.includes('.')) addNamespace(key, false)
      else if (hasUnknownTree && addNamespace(key, false)) words.add(key)
    }
    // the strings that stand for more than one message: `menu.${name}`, 'menu.' and, in `safelist`, `menu.*`
    const open = [
      ...openKeys,
      ...[...patterns.values()].flatMap(sameStart => [...sameStart.keys()]),
      ...[...usedKeys].filter(key => key.endsWith('.') && !certainKeys.has(key))
    ]
    const byText = new Map<string, Set<string>>()
    // the groups whose messages can all be used
    const groups = new Set<string>()
    for (const key of open) {
      const isCertain = openKeys.has(key)
      for (const [start, end] of splitKey(key)) {
        if (!addNamespace(start, isCertain)) break
        // it is more than a word
        words.delete(start)
        const text = end.replace(/[\0*].*$/s, '')
        if (text) addTo(byText, text, start)
        const group = getKnownStart(end)
        if (group && isCertain) addTo(byGroup, group, start)
      }
      const group = getKnownStart(key.replace(/\.$/, ''))
      if (!group || !(isCertain || RE_NAMESPACE.test(group))) continue
      if (isCertain) addTo(byGroup, group, '')
      // `errors` for `errors.${code}`, but not for `errors.http_${code}`
      if (group === key || /^[\0*.]+$/.test(key.slice(group.length))) groups.add(group)
    }
    // `user.json` can have the messages of `user.errors`
    const haveFiles = [...groups].every(group =>
      getNodes(group).some(namespace => localeFiles.some(names => isInPath(namespace, names)))
    )
    const shared = new Set(
      [...(localeFiles[0] ?? [])].filter(name => localeFiles.every(names => names.has(name)))
    )

    // the locales have the same paths
    const openNamespaces = new Map<string, string[]>()
    const getOpen = (path: string): string[] => {
      let found = openNamespaces.get(path)
      if (!found) {
        found = []
        for (let end = 1; end <= path.length; end++) {
          for (const namespace of byText.get(path.slice(0, end)) ?? []) {
            if (shouldKeepKey(`${namespace}.${path}`)) found.push(namespace)
          }
        }
        openNamespaces.set(path, found)
      }
      return found
    }
    return { ends, byEnd, byGroup, byName, certain, words, haveFiles, shared, getOpen }
  }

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

  function shouldKeepKey(keyPath: string): boolean {
    if (keepsAllKeys()) return true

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
  }

  return {
    usedKeys,
    dynamicFiles,
    unknownFiles,
    safelistPatterns,
    removedKeys,

    addKey(key: string, isKey = false) {
      const path = normalizeKey(key)
      for (const used of [key, path, ...getArrayKeys(path)]) {
        usedKeys.add(used)
        if (isKey) certainKeys.add(used)
      }
      reset()
    },

    addTree(key: string | undefined) {
      if (key === undefined) {
        hasUnknownTree = true
      } else {
        usedTrees.add(key)
        openKeys.add(key)
        this.addKey(key, true)
      }
      reset()
    },

    addPattern(parts: (string | undefined)[], isKey = false) {
      const key = joinParts(parts).replace(/\0+/g, UNKNOWN)
      // `${page}.${name}` can be any key
      const isSpecific = (key: string) =>
        isKey ? /[^\0\s.]/.test(key) : key.split(UNKNOWN)[0].length > 1

      for (const form of [key, normalizeKey(key)]) {
        // with the keys below it, as `tm()` can take it, too
        if (isSpecific(form)) {
          setPattern(form, true)
          if (isKey) openKeys.add(form)
        }
        // each unknown part can be the index of an array
        for (const array of getArrayKeys(form)) if (isSpecific(array)) setPattern(array, false)
      }
      reset()
    },

    markDynamic(file: string) {
      dynamicFiles.add(file)
    },

    shouldKeepKey,

    addLocaleFile(file: string) {
      localeFiles.push(getFileNames(file))
      reset()
    },

    createFilter(file: string, messages: object) {
      if (keepsAllKeys()) return () => true

      const { ends, byEnd, byGroup, byName, certain, words, haveFiles, shared, getOpen } =
        (namespaces ??= findNamespaces())
      const fileNames = getFileNames(file)
      const isShared = (namespace: string) => isInPath(namespace, shared)
      const isInFile = (namespace: string) => isInPath(namespace, fileNames)
      const candidates = [...fileNames].flatMap(name => [...(byName.get(name) ?? [])])
      const isUsedIn = (namespace: string, path: string) => shouldKeepKey(`${namespace}.${path}`)

      const analyze = (paths: string[]) => {
        // how many messages and groups are in use for sure, if the file is for a namespace, or if the paths are the whole
        // keys (`''`)
        const counts = new Map<string, number>()
        const count = (namespace: string) => counts.get(namespace) ?? 0
        const addAll = (namespaces: Iterable<string> = []) => {
          for (const namespace of namespaces) counts.set(namespace, count(namespace) + 1)
        }
        const nodes = new Set(paths.flatMap(getNodes))
        for (const path of paths) addAll(byEnd.get(path))
        for (const node of nodes) addAll(byGroup.get(node))
        const isWhole =
          count('') > 0 &&
          ![...counts].some(([namespace, value]) => namespace && value >= count(''))

        // `locales/en.json` with the messages of `locales` is not for `locales.${code}`, as it has them itself
        const hasItself = (namespace: string) => {
          const group = getKnownStart(namespace)
          const others = count('') - (byGroup.get(group)?.has('') ? 1 : 0)
          return nodes.has(group) && (isShared(namespace) || others > count(namespace))
        }
        const possible = candidates.filter(namespace => !hasItself(namespace))
        // `users.json` can also be for `pages.users`
        const most = Math.max(0, ...possible.filter(isInFile).map(count))
        let likely = possible.filter(
          namespace =>
            isInFile(namespace) || (certain.has(namespace) && (!most || count(namespace) > most))
        )

        // `en` of `locale: 'en'` can be for `tm(name)`, but not if the file is for something else
        if (isWhole || likely.some(namespace => !isShared(namespace) && count(namespace) > 0)) {
          likely = likely.filter(
            namespace =>
              !words.has(namespace) || !(isShared(namespace) || RE_LOCALE.test(namespace))
          )
        }

        const isClear =
          isWhole ||
          likely.some(
            namespace =>
              !isShared(namespace) && (count(namespace) > 0 || isUsedIn(namespace, UNKNOWN))
          )
        const isKnown =
          isClear ||
          // the messages could be those of a namespace without a file
          (haveFiles &&
            paths.some(
              path =>
                (path.includes('.') ? usedKeys : certainKeys).has(path) ||
                likely.some(namespace => isUsedIn(namespace, path))
            ))
        const isUsed = (path: string) =>
          shouldKeepKey(path) ||
          ends.has(path) ||
          likely.some(namespace => isUsedIn(namespace, path)) ||
          getOpen(path).some(namespace => !hasItself(namespace))
        return {
          hasWholeKeys: count('') > 0,
          hasMatches: likely.some(count),
          isClear,
          isKnown,
          isUsed
        }
      }

      const paths = getPaths(messages)
      const own = analyze(paths)
      const hasLocales = !own.hasWholeKeys && hasLocaleNames(messages)
      if (own.isClear && !hasLocales) return own.isUsed

      const below = analyze([...new Set(paths.map(getRest))].filter(Boolean))
      const isUsedBelow = (path: string) => path.includes('.') && below.isUsed(getRest(path))
      if (hasLocales && below.isClear && !own.hasMatches) return isUsedBelow
      if (own.isKnown || below.isKnown) return path => own.isUsed(path) || isUsedBelow(path)

      unknownFiles.add(file)
      return () => true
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
