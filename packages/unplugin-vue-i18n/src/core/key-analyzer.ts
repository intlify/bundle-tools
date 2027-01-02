import { parseYAML } from '@intlify/bundle-utils'
import createDebug from 'debug'
import { babelParse, parse, walk } from 'vue/compiler-sfc'
import { resolveNamespace } from '../utils'
import { joinParts, UNKNOWN } from './collector'

import type { UsedKeysCollector } from './collector'

type ParserPlugins = NonNullable<NonNullable<Parameters<typeof babelParse>[1]>['plugins']>
// a node of Babel, or of a template
type AstNode = { type: string | number; [key: string]: any }

const debug = createDebug(resolveNamespace('key-analyzer'))

// The functions that take the key of a message. `tm()` gives all messages below it. `d()` and `n()` take no such key
const RE_KEY_FUNCTION = /^\$?t[cem]?$/
const RE_TREE_FUNCTION = /^\$?tm$/
const RE_TRANSLATION_COMPONENT = /^(?:i18n-t|[iI]18nT|[Tt]ranslation)$/
const RE_RENDER_FUNCTION = /^(?:h|create(?:VNode|Element))$/
// the methods of an array that call a function with each item
const RE_ARRAY_METHOD = /^(?:map|flatMap|forEach|filter|find\w*|some|every)$/
// a key in a longer string: `menu.home` in `See menu.home`, and `close` in `$t:close`
const RE_KEY_IN_STRING =
  /(?<![\p{L}\p{N}_$.-])[\p{L}_$][\p{L}\p{N}_$-]*(?:\.[\p{L}\p{N}_$-]+)+|(?<=^[^\s:]+:)[^\s:]+$/gu
// a call in a text, but not in `can't(...)`. The groups are the name of the function, and the quote and the text of a key that
// is a string
const RE_TEXT_CALL =
  /(?<![\w$-])(?<!\w['’])([\w$]+)\s*(?:<[^<>()]*>\s*)?(?:\?\.)?\(\s*(?:(?:(["'])((?:(?!\2)[^\\\n])*)\2|(`)([^`\\$]*)`)\s*[,)])?/g
// one of these functions, or another one, as the first argument of a method
const RE_TEXT_CALLBACK = /\.(\w+)\(\s*(?:[\w$]+\??\.)*([\w$]+)\s*[,)]/g
// an object with the props of `<i18n-t>`
const RE_TEXT_PROPS = /(?:i18n-t|[iI]18nT|[Tt]ranslation)[\s(][\s\S]*?[\s(]v-bind\s*=/
// a link to another message: `@:menu.home`, `@.lower:menu['home']` or `@:{'two words'}`. The groups are the key, and the text
// in quotes. Without them, the key is a variable: `@:{name}`
const RE_LINK = /@(?:\.[^\s:@]+)?:\t*(?:([^ \t\r\n{@|()]+)|\{\s*'((?:[^'\\]|\\['\\])+)'\s*\}|\{)/g
// the other nodes of TypeScript are types
const RE_TS_WITH_CODE =
  /^TS(?:(?:As|Satisfies|NonNull|Instantiation)Expression|TypeAssertion|Enum\w*|Module\w*|ExportAssignment|ParameterProperty)$/

// the node types of a template
const TEXT = 2
const INTERPOLATION = 5
const ATTRIBUTE = 6

const SCRIPT_PLUGINS: ParserPlugins = [
  'typescript',
  'importAttributes',
  'explicitResourceManagement',
  'decorators-legacy',
  'decoratorAutoAccessors',
  'deferredImportEvaluation'
]

/**
 * Finds the keys that a source file can use, and adds them to the collector
 *
 * Every string is such a key, as it can reach `t()` through a variable. So for a call, this only looks at whether its key
 * is known. If not, the file has dynamic keys.
 *
 * @param options.isLocale - Whether this is a file with messages. It uses the keys that they link to: `@:menu.home`
 * @param options.defaultSFCLang - The format of an `<i18n>` block without `lang`
 */
export function analyzeFile(
  content: string,
  file: string,
  collector: UsedKeysCollector,
  { isLocale = false, defaultSFCLang = 'json' } = {}
): void {
  // the names of the functions in this file, such as `translate` for `t` after `const { t: translate } = useI18n()`
  const names = new Map<string, string>()

  if (isLocale) {
    analyzeLocale(content, file.split('.').at(-1)!)
  } else if (file.endsWith('.vue')) {
    analyzeVueSFC()
  } else if (/\.[cm]?[jt]sx?$/.test(file)) {
    analyzeScripts([{ content, lang: file.split('.').at(-1) }])
  } else {
    analyzeText(content)
  }

  /** Finds the calls of the functions in a text without an AST */
  function getCallsInText(text: string): RegExpExecArray[] {
    return [...text.matchAll(RE_TEXT_CALL)].filter(
      ([, name]) => names.has(name) || getOriginal(name)
    )
  }

  /** Whether the function with a name gives all messages below its key */
  function isTreeFunction(name: string): boolean {
    return RE_TREE_FUNCTION.test(names.get(name) ?? name)
  }

  function markDynamic(): void {
    collector.markDynamic(file)
  }

  function analyzeVueSFC(): void {
    const { descriptor } = parse(content, { sourceMap: false })
    const { script, scriptSetup, template, customBlocks } = descriptor

    // first, as the template can use the names in the scripts
    analyzeScripts([script, scriptSetup].filter(block => block != null))

    if (template?.src) {
      // this file is not one of the sources
      markDynamic()
    } else if (template?.ast && (!template.lang || template.lang === 'html')) {
      analyzeTemplate(template.ast as unknown as AstNode)
    } else if (template) {
      analyzeText(template.content)
    }

    // such as the title of a page in a `<route>` block
    for (const block of customBlocks) {
      if (block.type === 'i18n') analyzeLocale(block.content, block.lang ?? defaultSFCLang)
      else addStrings(block.content)
    }
  }

  /** Finds the keys that the messages of a locale file, or of an `<i18n>` block, link to */
  function analyzeLocale(content: string, lang: string): void {
    if (/^ya?ml$/.test(lang)) {
      // the parser is slow, and most files have no links
      if (!/@[.:\\]/.test(content)) return
      content = JSON.stringify(parseYAML(content))
    }
    // JSON, and a block that is only the object of the messages, is an expression
    const ast = parseCode(content, lang) ?? parseCode(`export default ${content}`, lang)
    if (!ast) return analyzeText(content)

    walk(ast, {
      enter(node: AstNode, parent: AstNode | null) {
        if (isString(node)) {
          if (!parent || !isConcatenation(parent)) analyzeLinks(joinParts(getParts(node)))
        } else if (isLinkedCall(node)) {
          analyzeCode(node.arguments[0])
          readKey(node.arguments[0])
        }
      }
    })
  }

  /** Finds the keys that a message links to */
  function analyzeLinks(message: string): void {
    for (const [, path, text] of message.matchAll(RE_LINK)) {
      // vue-i18n ignores a no-break space around a key
      const key = path?.trim() ?? text?.replace(/\\(.)/g, '$1')
      if (key && !key.includes(UNKNOWN)) {
        collector.addKey(key)
      } else {
        if (key) collector.addPattern([key], true)
        markDynamic()
      }
    }
  }

  function analyzeScripts(scripts: { content: string; lang?: string }[]): void {
    const asts = scripts.map(({ content, lang }) => {
      const ast = parseCode(content, lang)
      if (!ast) analyzeText(content)
      return ast
    })
    for (const ast of asts) if (ast) findNames(ast)
    for (const ast of asts) if (ast) analyzeCode(ast)
  }

  /** Finds the names of the functions in a script */
  function findNames(ast: AstNode): void {
    const add = (name: string | undefined, original: string | undefined) => {
      // the same name can be `t` in one place and `tm` in another. Take the one that gives more messages
      if (name && original && !RE_TREE_FUNCTION.test(names.get(name) ?? '')) {
        names.set(name, original)
      }
    }
    // the calls in another file are not known if they have another name
    const share = (name: string | undefined, original: string | undefined) => {
      if (original && !getOriginal(name)) readKey(undefined, RE_TREE_FUNCTION.test(original))
    }

    walk(ast, {
      enter(node: AstNode, parent: AstNode | null) {
        if (node.type === 'ObjectPattern') {
          // `const { t: translate } = useI18n()`
          for (const property of node.properties) {
            add(getBoundName(property.value), getOriginal(getPropertyName(property)))
          }
        } else if (node.type === 'ImportSpecifier' || node.type === 'ImportDefaultSpecifier') {
          add(node.local.name, getOriginal((node.imported ?? node.local).name))
        } else if (node.type === 'VariableDeclarator') {
          add(node.id.name, node.init ? getFunctionName(node.init) : undefined)
        } else if (
          (node.type === 'AssignmentExpression' || node.type === 'AssignmentPattern') &&
          node.left.name
        ) {
          // `translate = t`, also as the default of a parameter
          add(node.left.name, getFunctionName(node.right))
        } else if (
          // `app.config.globalProperties.$translate = i18n.global.t`
          node.type === 'AssignmentExpression' ||
          // `return { translate: t }`
          (node.type === 'ObjectProperty' && parent?.type === 'ObjectExpression') ||
          node.type === 'ClassProperty'
        ) {
          const name = node.left ? getMemberName(node.left) : getPropertyName(node)
          const value = node.right ?? node.value
          // `t` can also be another variable, such as in `{ time: t }`
          share(name, value ? getFunctionName(value, false) : undefined)
        } else if (node.type === 'ExportDefaultDeclaration') {
          share('default', getFunctionName(node.declaration))
        }
      },
      leave(node: AstNode) {
        if (node.type !== 'ExportNamedDeclaration') return
        // `export { t as translate }`
        for (const { local, exported } of node.specifiers) {
          share(exported.name, local && getFunctionName(local))
        }
        // `export const translate = i18n.global.t`
        for (const { id } of node.declaration?.declarations ?? []) {
          for (const { value } of id.properties ?? [{ value: id }]) {
            const name = getBoundName(value)
            share(name, name && names.get(name))
          }
        }
      }
    })
  }

  /**
   * Gets the name of the function that an expression gives, such as `t` for `i18n.global.t`
   *
   * @param isFunction - Whether to take a variable with the name `t` for this function if the file does not say where it is from
   */
  function getFunctionName(node: AstNode, isFunction = true): string | undefined {
    if (node.type === 'Identifier') {
      return names.get(node.name) ?? (isFunction ? getOriginal(node.name) : undefined)
    }
    if (node.type === 'CallExpression') {
      // `t.bind(i18n.global)`
      return getMemberName(node.callee) === 'bind' ? getFunctionName(node.callee.object) : undefined
    }
    if (node.type === 'ConditionalExpression') {
      return (
        getFunctionName(node.consequent, isFunction) ?? getFunctionName(node.alternate, isFunction)
      )
    }
    if (node.type === 'LogicalExpression') {
      return getFunctionName(node.left, isFunction) ?? getFunctionName(node.right, isFunction)
    }
    // `t as Translate` and so on
    if (node.expression) return getFunctionName(node.expression, isFunction)
    return getOriginal(getMemberName(node))
  }

  function analyzeCode(ast: AstNode): void {
    walk(ast, {
      enter(this: { skip: () => void }, node: AstNode, parent: AstNode | null, prop: string) {
        const type = String(node.type)
        // a type is no code, and the path of an import is no key
        if (isType(node) || prop === 'source') return this.skip()

        if (isString(node)) {
          // a part of a longer string is looked at with this one
          if (!parent || !isConcatenation(parent)) addParts(getParts(node))
        } else if (type === 'CallExpression' || type === 'OptionalCallExpression') {
          analyzeCall(node)
        } else if (type === 'JSXOpeningElement') {
          analyzeJsxElement(node)
        } else if (type === 'ObjectProperty' && parent?.type === 'ObjectExpression') {
          const name = getPropertyName(node)
          // `h(I18nT, { keypath: 'key' })`
          if (name === 'keypath') readKey(node.value)
          // the template of a component that is not in a `.vue` file
          else if (name === 'template') analyzeText(getText(node.value) ?? '')
        }
      }
    })
  }

  function analyzeCall({ callee, arguments: args }: AstNode): void {
    const name = getFunctionName(callee)
    const method = name ? undefined : getMemberName(callee)
    const target = method && getFunctionName(callee.object)
    const callback = method && RE_ARRAY_METHOD.test(method) && args[0] && getFunctionName(args[0])
    if (name) {
      if (args.length > 0) readKey(args[0], RE_TREE_FUNCTION.test(name))
    } else if (target && method === 'call') {
      // `t.call(i18n.global, key)`
      readKey(args[1], RE_TREE_FUNCTION.test(target))
    } else if (target && method === 'apply') {
      // `t.apply(i18n.global, [key])`
      readKey(args[1]?.elements?.[0], RE_TREE_FUNCTION.test(target))
    } else if (callback) {
      // `keys.map(t)`
      readKey(undefined, RE_TREE_FUNCTION.test(callback))
    } else if (
      RE_RENDER_FUNCTION.test(callee.name) &&
      args[1] &&
      RE_TRANSLATION_COMPONENT.test(args[0].name ?? getText(args[0]))
    ) {
      // `h(I18nT, props)`
      readProps(args[1])
    } else if (isLinkedCall({ callee, arguments: args })) {
      readKey(args[0])
    }
  }

  /** Looks at whether an expression gives a key that is known */
  function readKey(node: AstNode | undefined, isTree = false): void {
    const text = node && getText(node)
    if (text !== undefined) {
      if (isTree) collector.addTree(text)
      else collector.addKey(text, true)
    } else if (node?.type === 'ConditionalExpression') {
      readKey(node.consequent, isTree)
      readKey(node.alternate, isTree)
    } else if (node?.type === 'LogicalExpression') {
      // the left side of `&&` is a condition
      if (node.operator !== '&&') readKey(node.left, isTree)
      readKey(node.right, isTree)
    } else if (node?.expression) {
      // `'key' as string` and so on
      readKey(node.expression, isTree)
    } else {
      if (node) collector.addPattern(getParts(node), true)
      // any string can be the key of `tm()` then
      if (isTree) collector.addTree(undefined)
      markDynamic()
    }
  }

  /** Looks at whether the props of `<i18n-t>` can have a `keypath` that is not known. `analyzeCode()` reads a known one */
  function readProps(node: AstNode | undefined): void {
    const props = node?.type === 'ObjectExpression' ? node.properties.map(getPropertyName) : ['']
    // a spread has no name
    if (!props.includes('keypath') && props.some((name: string | undefined) => !name)) markDynamic()
  }

  // The component can have any name, as with `import { I18nT as Text } from 'vue-i18n'`, so each `keypath` is a key
  function analyzeJsxElement({ name, attributes }: AstNode): void {
    const keypath = attributes.find((attribute: AstNode) => attribute.name?.name === 'keypath')
    if (keypath?.value?.expression) readKey(keypath.value.expression)
    if (!keypath && RE_TRANSLATION_COMPONENT.test(name.name)) {
      for (const { argument } of attributes) if (argument) readProps(argument)
    }
  }

  function analyzeTemplate(node: AstNode): void {
    if (node.type === INTERPOLATION) {
      analyzeExpression(node.content)
    } else if (node.type === TEXT) {
      // the template can have other delimiters than `{{ }}`
      if (getCallsInText(node.content).length > 0) analyzeText(node.content)
    }

    const props: AstNode[] = node.props ?? []
    const isTranslation = RE_TRANSLATION_COMPONENT.test(node.tag)
    const hasKeypath = props.some(({ name, arg }) => (arg?.content ?? name) === 'keypath')
    for (const prop of props) {
      if (prop.type === ATTRIBUTE) {
        if (prop.value) addString(prop.value.content)
        continue
      }

      const { name, arg, exp } = prop
      if (arg && !arg.isStatic) analyzeExpression(arg)
      const ast = analyzeExpression(exp)

      if (name === 't') {
        // `v-t="'key'"` or `v-t="{ path: 'key' }"`
        const path = ast?.properties?.find((node: AstNode) => getPropertyName(node) === 'path')
        readKey(path?.value ?? ast)
      } else if (name === 'bind') {
        if (arg?.content === 'keypath') readKey(ast)
        else if (!arg && isTranslation && !hasKeypath) readProps(ast)
      }
    }

    for (const child of node.children ?? []) analyzeTemplate(child)
  }

  /** Looks at an expression of a template, and gives its AST */
  function analyzeExpression(exp: AstNode | undefined): AstNode | undefined {
    if (!exp?.content.trim()) return
    // Vue 3.4 and later parse the expressions, but not one that is only a variable (`null`), or the one of `v-for`.
    // `item of items` is no expression, but the parser goes on after its error
    const ast =
      exp.ast ||
      (exp.ast === null
        ? { type: 'Identifier', name: exp.content }
        : (parseCode(`(${exp.content})`)?.body[0]?.expression ?? parseCode(exp.content)))
    if (ast) analyzeCode(ast)
    else analyzeText(exp.content)
    return ast
  }

  /** Takes a string as a key, and also the keys in it, such as `menu.home` of `$t:menu.home` */
  function addString(text: string): void {
    collector.addKey(text)
    addKeysInString(text)
  }

  function addKeysInString(text: string): void {
    for (const [key] of text.matchAll(RE_KEY_IN_STRING)) collector.addKey(key)
  }

  function addParts(parts: (string | undefined)[]): void {
    // the string can be a message
    analyzeLinks(joinParts(parts))
    if (!parts.includes(undefined)) return addString(parts.join(''))
    collector.addPattern(parts)
    // `prefix + 'menu.home'`, as the prefix can be empty
    for (const part of parts.slice(1)) if (part) addKeysInString(part)
  }

  /** Looks at a source without an AST, such as a Pug template */
  function analyzeText(text: string): void {
    addStrings(text)
    for (const [, name, , key, , literal] of getCallsInText(text)) {
      const known = key ?? literal
      if (known === undefined) markDynamic()
      else collector.addKey(known, true)
      if (isTreeFunction(name)) collector.addTree(known)
    }
    // `keys.map(t)`
    for (const [, method, name] of text.matchAll(RE_TEXT_CALLBACK)) {
      if (RE_ARRAY_METHOD.test(method) && (names.has(name) || getOriginal(name))) {
        readKey(undefined, isTreeFunction(name))
      }
    }
    // `:keypath="key"` and `v-t="key"`, but not `v-t="'key'"`. And `i18n-t(v-bind="props")`
    if (
      RE_TEXT_PROPS.test(text) ||
      /(?<![\w-])(?:(?:v-bind)?:keypath|v-t)\s*=\s*(["'])(?!\s*["'`][^"'`$]*["'`]\s*\1)/.test(text)
    ) {
      markDynamic()
    }
    for (const [, start] of text.matchAll(/["'`]([^"'`\n]+?)(?:\$\{|["']\s*\+)/g)) {
      collector.addPattern([start, undefined])
    }
  }

  /** Takes each quoted text and each word as a key */
  function addStrings(text: string): void {
    // look ahead, as a quote can also be the start of the next text
    for (const [, , quoted] of text.matchAll(/(?=(["'`])(.+?)\1)/g)) collector.addKey(quoted)
    for (const [word] of text.matchAll(/[^\s"'`,;:(){}<>[\]=]+/g)) collector.addKey(word)
  }
}

/** Parses a script, or gives `undefined` if this is not possible */
function parseCode(code: string, lang = 'js'): AstNode | undefined {
  try {
    return babelParse(code, {
      sourceType: 'module',
      // `<T>value` of TypeScript looks like JSX
      plugins: /^[cm]?ts$/.test(lang) ? SCRIPT_PLUGINS : [...SCRIPT_PLUGINS, 'jsx'],
      errorRecovery: true,
      attachComment: false
    }).program
  } catch (error) {
    debug('failed to parse', error)
    return undefined
  }
}

/** Gets the `name` of `object.name` and `object['name']` */
function getMemberName(node: AstNode): string | undefined {
  if (!node.property) return
  return node.computed ? getText(node.property) : node.property.name
}

const getPropertyName = ({ key, computed }: AstNode): string | undefined =>
  computed ? undefined : (key?.name ?? key?.value)

/** Gets the name of a function if it takes the key of a message */
const getOriginal = (name: string | undefined): string | undefined =>
  name && RE_KEY_FUNCTION.test(name) ? name : undefined

/** Gets the name of a variable in a pattern, which can have a default: `{ t: translate = fallback }` */
const getBoundName = (node: AstNode | undefined): string | undefined => (node?.left ?? node)?.name

/** Gets the text of a string, or `undefined` if it is not known */
function getText(node: AstNode): string | undefined {
  const parts = getParts(node)
  return parts.includes(undefined) ? undefined : parts.join('')
}

const isType = ({ type }: AstNode): boolean =>
  String(type).startsWith('TS') && !RE_TS_WITH_CODE.test(String(type))

/** Whether this is `linked(key)` in a message that is a function */
const isLinkedCall = ({ callee, arguments: args }: Partial<AstNode>): boolean =>
  args?.length > 0 && (callee.name ?? getMemberName(callee)) === 'linked'

const isString = (node: AstNode): boolean => node.type === 'StringLiteral' || isConcatenation(node)

const isConcatenation = (node: AstNode): boolean =>
  node.type === 'TemplateLiteral' || (node.type === 'BinaryExpression' && node.operator === '+')

/** Gets the parts of a string that is put together, with `undefined` for those that are not known */
function getParts(node: AstNode, parts: (string | undefined)[] = []): (string | undefined)[] {
  if (node.type === 'StringLiteral') {
    parts.push(node.value)
  } else if (node.type === 'TemplateLiteral') {
    for (const [i, { value }] of node.quasis.entries()) {
      parts.push(value.cooked ?? undefined)
      if (i < node.expressions.length) getParts(node.expressions[i], parts)
    }
  } else if (isConcatenation(node)) {
    getParts(node.left, parts)
    getParts(node.right, parts)
  } else {
    parts.push(undefined)
  }
  return parts
}
