/**
 * Code generator for i18n yaml resource
 */

import { isString } from '@intlify/shared'
import { getStaticYAMLValue, parseYAML } from 'yaml-eslint-parser'
import {
  createCodeGenerator,
  createResourceError,
  createResourceParseError,
  describeValue,
  excludeLocales,
  filterMessageKeys,
  filterMultiLocaleMessages,
  generateMessageFunction,
  generateResourceAst,
  mapLinesColumns,
  stringifyValue
} from './codegen'

import type { RawSourceMap } from 'source-map'
import type { AST } from 'yaml-eslint-parser'
import type { CodeGenerator, CodeGenFunction, CodeGenOptions, CodeGenResult } from './codegen'

type YAMLDocument = AST.YAMLDocument
type YAMLNode = AST.YAMLNode
type YAMLProgram = AST.YAMLProgram

/**
 * @internal
 */
export function generate(
  targetSource: string | Buffer,
  {
    type = 'plain',
    onlyLocales = [],
    filename = 'vue-i18n-loader.yaml',
    inSourceMap = undefined,
    locale = '',
    isGlobal = false,
    sourceMap = false,
    env = 'development',
    forceStringify = false,
    onError = undefined,
    strictMessage = true,
    escapeHtml = false,
    jit = false,
    usedKeyFilter = undefined
  }: CodeGenOptions
): CodeGenResult<YAMLProgram> {
  let value = stripBOM(Buffer.isBuffer(targetSource) ? targetSource.toString() : targetSource)

  const options = {
    type,
    source: value,
    sourceMap,
    locale,
    isGlobal,
    inSourceMap,
    env,
    filename,
    forceStringify,
    onError,
    strictMessage,
    escapeHtml,
    jit
  } as CodeGenOptions

  let ast: YAMLProgram
  try {
    ast = parseYAML(value, { filePath: filename })
  } catch (err) {
    // yaml-eslint-parser counts columns from 0, jsonc-eslint-parser from 1
    throw createResourceParseError(err, options, 1)
  }

  // the top-level value must be a mapping. an empty document and `null` are treated as an empty mapping.
  const rootDocument = getRootDocument(ast, options)
  const content = rootDocument?.content
  // unwrap anchors and tags to check the node type
  const root = content?.type === 'YAMLWithMeta' ? content.value : content
  if (root?.type !== 'YAMLMapping') {
    // an alias is checked by the node type, because its value is resolved to `null`.
    // the others are resolved with their tags and the YAML version (e.g. `!!str null` is a string).
    const isAlias = root?.type === 'YAMLAlias'
    const rootValue = rootDocument == null || isAlias ? null : getStaticYAMLValue(rootDocument)
    if (isAlias || rootValue !== null) {
      const actual = isAlias ? 'an alias' : describeValue(rootValue)
      throw createResourceError(
        `You need to define an object as the locale messages at the top level, but got ${actual}`,
        options
      )
    }
    value = JSON.stringify({})
    ast = parseYAML(value, { filePath: filename })
    options.source = undefined
  }

  if (!locale && type === 'sfc' && onlyLocales?.length) {
    // pass the document, to resolve the values with its YAML version
    const messages = getStaticYAMLValue(getRootDocument(ast, options)!) as Record<string, unknown>

    value = JSON.stringify(
      excludeLocales({
        messages,
        onlyLocales
      })
    )
    ast = parseYAML(value, { filePath: filename })
  }

  if (locale && onlyLocales?.length && !onlyLocales.includes(locale)) {
    value = JSON.stringify({})
    ast = parseYAML(value, { filePath: filename })
    options.locale = ''
    options.source = undefined
  }

  // Tree-shaking: filter unused message keys
  if (usedKeyFilter) {
    // pass the document, to resolve the values with its YAML version
    const messages = getStaticYAMLValue(getRootDocument(ast, options)!) as Record<string, unknown>
    const isMultiLocale = !locale && type === 'sfc'
    const filtered = isMultiLocale
      ? filterMultiLocaleMessages(messages, usedKeyFilter)
      : filterMessageKeys(messages, usedKeyFilter)
    value = JSON.stringify(filtered)
    ast = parseYAML(value, { filePath: filename })
    options.source = value
  }

  const generator = createCodeGenerator(options)
  const codeMaps = _generate(generator, ast, options)

  const { code, map } = generator.context()
  // prettier-ignore
  const newMap = map
    ? mapLinesColumns((map as any).toJSON(), codeMaps, inSourceMap) || null
    : null
  return {
    ast,
    code,
    map: newMap != null ? newMap : undefined
  }
}

/**
 * Parse a yaml resource, without compiling its messages
 *
 * @internal
 */
export function parse(source: string): unknown {
  return getStaticYAMLValue(parseYAML(stripBOM(source)))
}

/**
 * yaml-eslint-parser does not accept a BOM, so strip it as ESLint does before parsing
 */
function stripBOM(source: string): string {
  return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source
}

/**
 * Get the only non-empty document.
 */
function getRootDocument(ast: YAMLProgram, options: CodeGenOptions): YAMLDocument | null {
  // empty documents (e.g. a trailing `---`) generate nothing, so skip them
  const documents = ast.body.filter(doc => doc.content != null)
  if (documents.length > 1) {
    throw createResourceError(
      `You need to define the locale messages in a single YAML document, but got ${documents.length} documents`,
      options
    )
  }
  return documents[0] ?? null
}

function _generate(
  generator: CodeGenerator,
  node: YAMLProgram,
  options: CodeGenOptions = {}
): Map<string, RawSourceMap> {
  const propsCountStack = [] as number[]
  const pathStack = [] as string[]
  const itemsCountStack = [] as number[]
  const { forceStringify } = generator.context()
  const codeMaps = new Map<string, RawSourceMap>()
  const { type, sourceMap, isGlobal, locale, jit } = options

  const _codegenFn: CodeGenFunction = jit ? generateResourceAst : generateMessageFunction

  function codegenFn(value: string) {
    const { code, map } = _codegenFn(value, options, pathStack)
    sourceMap && map != null && codeMaps.set(value, map)
    return code
  }

  const componentNamespace = '_Component'

  const visitor = {
    enterNode(node: YAMLNode, parent: YAMLNode | null) {
      if (parent?.type === 'YAMLSequence') {
        const lastIndex = itemsCountStack.length - 1
        const currentCount = parent.entries.length - itemsCountStack[lastIndex]
        pathStack.push(currentCount.toString())
        itemsCountStack[lastIndex] = --itemsCountStack[lastIndex]
      } else if (parent?.type === 'YAMLMapping') {
        const lastIndex = propsCountStack.length - 1
        propsCountStack[lastIndex] = --propsCountStack[lastIndex]
      }

      switch (node.type) {
        case 'Program':
          if (type === 'plain') {
            generator.push(`const resource = `)
          } else if (type === 'sfc') {
            const variableName = !isGlobal ? '__i18n' : '__i18nGlobal'
            const localeName = JSON.stringify(locale ?? `""`)
            generator.push(`export default function (Component) {`)
            generator.indent()
            generator.pushline(`const ${componentNamespace} = Component`)
            generator.pushline(
              `${componentNamespace}.${variableName} = ${componentNamespace}.${variableName} || []`
            )
            generator.push(`${componentNamespace}.${variableName}.push({`)
            generator.indent()
            generator.pushline(`"locale": ${localeName},`)
            generator.push(`"resource": `)
          }
          break
        case 'YAMLMapping':
          generator.push(`{`)
          generator.indent()
          propsCountStack.push(node.pairs.length)
          break
        case 'YAMLSequence':
          generator.push(`[`)
          generator.indent()
          itemsCountStack.push(node.entries.length)
          break
        case 'YAMLPair': {
          if (node.key?.type !== 'YAMLScalar') break
          const valueNode = node.value?.type === 'YAMLScalar' ? node.value : null
          if (valueNode || node.value === null) {
            const name = node.key.value
            const value = valueNode ? valueNode.value : null
            const strName = JSON.stringify(name)
            const strValue = stringifyValue(value)
            name && pathStack.push(name.toString())
            generator.push(`${strName}: `)
            if (isString(value)) {
              generator.push(codegenFn(value), valueNode ?? undefined, value)
            } else if (forceStringify) {
              generator.push(codegenFn(strValue), valueNode ?? undefined, strValue)
            } else {
              generator.push(strValue)
            }
          } else if (node.value?.type === 'YAMLMapping' || node.value?.type === 'YAMLSequence') {
            const name = node.key.value
            name && pathStack.push(name.toString())
            generator.push(`${JSON.stringify(name)}: `)
          }
          break
        }
        case 'YAMLScalar':
          if (parent?.type === 'YAMLSequence') {
            const value = node.value
            const strValue = stringifyValue(value)
            if (isString(value)) {
              generator.push(codegenFn(value), node, value)
            } else if (forceStringify) {
              generator.push(codegenFn(strValue), node, strValue)
            } else {
              generator.push(strValue)
            }
          }
          break
        default:
          break
      }
    },
    leaveNode(node: YAMLNode, parent: YAMLNode | null) {
      switch (node.type) {
        case 'Program':
          if (type === 'sfc') {
            generator.deindent()
            generator.push(`})`)
            generator.deindent()
            generator.push(`}`)
          } else if (type === 'plain') {
            generator.push(`\n`)
            generator.push('export default resource')
          }
          break
        case 'YAMLMapping':
          if (propsCountStack[propsCountStack.length - 1] === 0) {
            pathStack.pop()
            propsCountStack.pop()
          }
          generator.deindent()
          generator.push(`}`)
          break
        case 'YAMLSequence':
          if (itemsCountStack[itemsCountStack.length - 1] === 0) {
            pathStack.pop()
            itemsCountStack.pop()
          }
          generator.deindent()
          generator.push(`]`)
          break
        default:
          break
      }

      // if not last obj property or array value
      const stackArr = node.type === 'YAMLPair' ? propsCountStack : itemsCountStack
      if (parent?.type === 'YAMLSequence' || parent?.type === 'YAMLMapping') {
        if (stackArr[stackArr.length - 1] !== 0) {
          pathStack.pop()
          generator.pushline(`,`)
        } else if (node.type === 'YAMLScalar') {
          generator.pushline(`,`)
        }
      }
    }
  }

  const nullScalar = {
    type: 'YAMLScalar',
    style: 'plain',
    strValue: 'null',
    value: null,
    raw: 'null'
  } as unknown as YAMLNode

  function visit(current: YAMLNode | null, parent: YAMLNode | null) {
    if (current === null) return

    visitor.enterNode(current, parent)

    switch (current.type) {
      case 'Program':
        for (const document of current.body) visit(document, current)
        break
      case 'YAMLDocument':
        for (const directive of current.directives) visit(directive, current)
        visit(current.content, current)
        break
      case 'YAMLMapping':
        for (const pair of current.pairs) visit(pair, current)
        break
      case 'YAMLPair':
        visit(current.key, current)
        visit(current.value, current)
        break
      case 'YAMLSequence':
        for (const entry of current.entries) {
          if (entry === null) {
            // `traverseNodes` skips empty sequence entries, but they are `null` values.
            visitor.enterNode(nullScalar, current)
            visitor.leaveNode(nullScalar, current)
          } else {
            visit(entry, current)
          }
        }
        break
      case 'YAMLWithMeta':
        visit(current.anchor, current)
        visit(current.tag, current)
        visit(current.value, current)
        break
      default:
        break
    }

    visitor.leaveNode(current, parent)
  }

  visit(node, null)

  return codeMaps
}
