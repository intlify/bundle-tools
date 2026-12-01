import { hasOwn, isBoolean } from '@intlify/shared'
import { transformVTDirective } from '@intlify/vue-i18n-extensions'
import createDebug from 'debug'
import path from 'node:path'
import { babelParse } from 'vue/compiler-sfc'
import { checkVuePlugin, getVitePlugin, normalizePath, resolveNamespace } from '../utils'
import { getDescriptor, getVuePluginOptions, parseVueRequest } from '../vue'

import type { TranslationSignatureResolver } from '@intlify/vue-i18n-extensions'
import type { TSESTree } from '@typescript-eslint/types'
import type { RollupPlugin, UnpluginOptions } from 'unplugin'
import type { TranslationDirectiveResolveIndetifier, VuePluginResolvedOptions } from '../vue'
import type { ResolvedOptions } from './options'

type ParserPlugins = NonNullable<NonNullable<Parameters<typeof babelParse>[1]>['plugins']>
type AstNode = { type: string; start: number; [key: string]: any }
type AstScope = { node: AstNode; parent: AstNode | undefined }

const debug = createDebug(resolveNamespace('directive'))
export function directivePlugin({
  optimizeTranslationDirective,
  translationIdentifiers
}: ResolvedOptions): UnpluginOptions {
  let vuePlugin: RollupPlugin | null = null
  let vuePluginOptions: VuePluginResolvedOptions | null = null

  const excludeLangs = ['pug', 'jsx', 'tsx']

  return {
    name: resolveNamespace('directive'),
    enforce: 'pre',
    vite: {
      config(config) {
        // @ts-expect-error -- TODO
        vuePlugin = getVitePlugin(config, 'vite:vue')
        if (!checkVuePlugin(vuePlugin!)) {
          return
        }

        if (optimizeTranslationDirective) {
          vuePlugin!.api.options = resolveVueOptions(
            vuePlugin!,
            optimizeTranslationDirective,
            translationIdentifiers
          )
          debug(`vite:vue options['template']:`, vuePlugin!.api.options)
        }
      },

      configResolved(config) {
        vuePlugin = getVitePlugin(config, 'vite:vue')
        if (!checkVuePlugin(vuePlugin)) {
          return
        }
      }
    },

    async transform(code, id) {
      if (id.endsWith('.vue')) {
        const { filename, query } = parseVueRequest(id)
        if (!excludeLangs.includes(query.lang ?? '')) {
          // lazy load vue plugin options
          if (vuePluginOptions == null) {
            vuePluginOptions = getVuePluginOptions(vuePlugin!)
          }
          if (vuePluginOptions?.compiler) {
            analyzeIdentifiers(
              getDescriptor(filename, code, vuePluginOptions),
              vuePluginOptions,
              translationIdentifiers
            )
            return {
              code,
              map: { version: 3, mappings: '', sources: [] } as any
            }
          }
        }
      }
    }
  }
}

function resolveVueOptions(
  vuePlugin: RollupPlugin,
  optimizeTranslationDirective: ResolvedOptions['optimizeTranslationDirective'],
  translationIdentifiers: ResolvedOptions['translationIdentifiers']
): any {
  const vueOptions = vuePlugin.api.options
  vueOptions.template ||= {}
  vueOptions.template.compilerOptions ||= {}
  vueOptions.template.compilerOptions.directiveTransforms ||= {}

  /**
   * NOTE:
   * This is a custom translation signature resolver for Vue SFC.
   * The resolver works by this plugin.
   * That is analyzing the identifier of the `t` function exposed by `useI18n` in vue-i18n.
   * The analyzed identifier is replaced by the directive transform of the Vue compiler.
   */
  const translationSignatureResolver: TranslationSignatureResolver = (context, baseResolver) => {
    const { filename } = context
    const vuePluginOptions = getVuePluginOptions(vuePlugin)
    const normalizedFilename = normalizePath(path.relative(vuePluginOptions.root, filename))
    const resolveIdentifier = translationIdentifiers.get(normalizedFilename)
    debug('resolved vue-i18n Identifier', resolveIdentifier)
    if (resolveIdentifier == null) {
      return undefined
    }
    // the template of `<script setup>` sees only the bindings of the script, anything else would
    // throw a ReferenceError when rendering in production, and warn in development
    if (resolveIdentifier.scriptSetup && !hasOwn(context.bindingMetadata, resolveIdentifier.key)) {
      return undefined
    }

    if (resolveIdentifier.type === 'identifier') {
      return baseResolver(context, resolveIdentifier.key)
    } else {
      // object
      const resolvedSignature = baseResolver(context, resolveIdentifier.key)
      return resolveIdentifier?.style === 'script-setup'
        ? `${resolvedSignature}.t`
        : resolvedSignature
    }
  }

  vueOptions.template.compilerOptions.directiveTransforms.t = transformVTDirective({
    translationSignatures: isBoolean(optimizeTranslationDirective)
      ? translationSignatureResolver
      : optimizeTranslationDirective
  })

  return vueOptions
}

function analyzeIdentifiers(
  descriptor: ReturnType<typeof getDescriptor>,
  { root }: VuePluginResolvedOptions,
  translationIdentifiers: Map<string, TranslationDirectiveResolveIndetifier>
) {
  const script = descriptor.scriptSetup?.content ? descriptor.scriptSetup : descriptor.script
  const source = script?.content
  debug('getDescriptor content', source)
  if (!source) {
    return
  }

  const ast = babelParse(source, {
    sourceType: 'module',
    plugins: resolveParserPlugins(script!.lang),
    errorRecovery: true,
    attachComment: false
  }).program as unknown as TSESTree.Program

  const importLocalName = getImportLocalName(ast, 'vue-i18n', 'useI18n')
  if (importLocalName == null) {
    return
  }
  debug('importLocalName', importLocalName)
  const resolvedIdentifier = getVueI18nIdentifier(ast, importLocalName!)

  if (resolvedIdentifier) {
    const normalizedFilename = normalizePath(path.relative(root, descriptor.filename))
    debug('set vue-i18n resolved identifier: ', resolvedIdentifier)
    translationIdentifiers.set(normalizedFilename, {
      ...resolvedIdentifier,
      scriptSetup: script === descriptor.scriptSetup
    })
  }
}

/**
 * Same plugins as `@vue/compiler-sfc` uses to compile the script, a script it can compile is one
 * we can parse.
 */
function resolveParserPlugins(lang: string | null | undefined): ParserPlugins {
  const plugins: ParserPlugins = ['estree', 'importAttributes']
  if (lang === 'jsx' || lang === 'tsx') {
    plugins.push('jsx')
  }
  if (lang === 'ts' || lang === 'tsx') {
    plugins.push(
      'typescript',
      'explicitResourceManagement',
      'decorators-legacy',
      'decoratorAutoAccessors',
      'deferredImportEvaluation'
    )
  }
  return plugins
}

function getImportLocalName(
  program: TSESTree.Program,
  source: string,
  imported: string
): string | null {
  const importDecl = getImportDeclaration(program, source)
  if (importDecl) {
    const specifierNode = importDecl.specifiers.find(
      specifierNode =>
        isImportedIdentifierInImportClause(specifierNode) &&
        specifierNode.imported.name === imported
    )
    return specifierNode ? specifierNode.local.name : null
  }
  return null
}

function getImportDeclaration(program: TSESTree.Program, source: string) {
  const importDecl = program.body.find(
    node => node.type === 'ImportDeclaration' && node.source.value === source
  )
  return importDecl ? (importDecl as TSESTree.ImportDeclaration) : null
}

function isImportedIdentifierInImportClause(
  node: TSESTree.ImportClause
): node is TSESTree.ImportClause & { imported: TSESTree.Identifier } {
  return 'imported' in node
}

function getVueI18nIdentifier(program: TSESTree.Program, local: string) {
  // Get the CallExpression and ReturnStatement needed for analysis from the program.
  const { callExpressionParent, returnStatement } = getCallExpressionAndReturnStatement(
    program,
    local
  )

  // Get the AST Nodes from `id` prop on VariableDeclarator
  // e.g. `const { t } = useI18n()`
  //  VariableDeclarator Node: `{ t } = useI18n()`
  //  expeted AST Nodes: `{ t }`
  // If the CallExpression cannot be found, `useI18n` is not called and there is no id either
  const id = getVariableDeclarationIdFrom(callExpressionParent)
  if (id == null) {
    return null
  }

  // parse variable id from AST Nodes
  const variableIdPairs = parseVariableId(id)
  debug('variableIdPairs:', variableIdPairs)

  // parse variable id from RestStatement Node
  const returnVariableIdPairs = parseReturnStatement(returnStatement)
  debug('returnVariableIdPairs:', returnVariableIdPairs)

  // resolve identifier
  return resolveIdentifier(variableIdPairs, returnVariableIdPairs)
}

function getCallExpressionAndReturnStatement(
  program: TSESTree.Program,
  local: string
): {
  callExpressionParent: AstNode | undefined
  returnStatement: TSESTree.ReturnStatement | null
} {
  const reference = findCallReference(program as unknown as AstNode, local)

  let returnStatement: TSESTree.ReturnStatement | null = null
  const scope = reference?.scope
  if (
    scope?.node.type === 'FunctionExpression' &&
    scope.parent?.type === 'Property' &&
    scope.parent.key.type === 'Identifier' &&
    scope.parent.key.name === 'setup'
  ) {
    returnStatement = scope.node.body.body.find((statement: AstNode) => {
      return statement.type === 'ReturnStatement'
    }) as TSESTree.ReturnStatement | null
  }

  return { callExpressionParent: reference?.callExpressionParent, returnStatement }
}

/**
 * Find the first identifier in the source that is the callee or an argument of a call and that
 * refers to the binding `name` of the module scope, with the scope it is in.
 */
function findCallReference(
  program: AstNode,
  name: string
): { callExpressionParent: AstNode | undefined; scope: AstScope | undefined } | null {
  const scopes: AstScope[] = []
  let shadowed = 0

  function visit(
    node: AstNode,
    parent?: AstNode,
    grandparent?: AstNode
  ): ReturnType<typeof findCallReference> {
    if (node.type === 'Identifier') {
      return node.name === name && parent?.type === 'CallExpression' && shadowed === 0
        ? { callExpressionParent: grandparent, scope: scopes[scopes.length - 1] }
        : null
    }

    const scope = isScope(node, parent)
    const shadows = scope && declaresInScope(node, name)
    if (scope) {
      scopes.push({ node, parent })
    }
    if (shadows) {
      shadowed++
    }
    for (const child of getChildren(node)) {
      const found = visit(child, node, parent)
      if (found) {
        return found
      }
    }
    if (shadows) {
      shadowed--
    }
    if (scope) {
      scopes.pop()
    }
    return null
  }

  // a declaration of the module scope is the binding itself
  for (const child of getChildren(program)) {
    const found = visit(child, program)
    if (found) {
      return found
    }
  }
  return null
}

function isNode(value: unknown): value is AstNode {
  return value != null && typeof (value as AstNode).type === 'string'
}

/**
 * The child nodes in source order
 */
function getChildren(node: AstNode): AstNode[] {
  const children: AstNode[] = []
  for (const key in node) {
    const value = node[key]
    if (isNode(value)) {
      children.push(value)
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          children.push(item)
        }
      }
    }
  }
  return children.sort((a, b) => a.start - b.start)
}

function isFunction(node: AstNode | undefined): boolean {
  return (
    node?.type === 'FunctionDeclaration' ||
    node?.type === 'FunctionExpression' ||
    node?.type === 'ArrowFunctionExpression'
  )
}

function isLexicalFor(node: AstNode): boolean {
  const declaration = node.type === 'ForStatement' ? node.init : node.left
  return declaration?.type === 'VariableDeclaration' && declaration.kind !== 'var'
}

function isScope(node: AstNode, parent: AstNode | undefined): boolean {
  switch (node.type) {
    case 'BlockStatement':
      // the body of a function is not a scope of its own
      return !isFunction(parent)
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement':
      return isLexicalFor(node)
    case 'StaticBlock':
    case 'CatchClause':
    case 'SwitchStatement':
    case 'ClassDeclaration':
    case 'ClassExpression':
    case 'TSModuleDeclaration':
    case 'TSEnumDeclaration':
      return true
    default:
      return isFunction(node)
  }
}

/**
 * Whether the scope of `node` has a binding for `name`, which then shadows the one of the module
 */
function declaresInScope(node: AstNode, name: string): boolean {
  switch (node.type) {
    case 'BlockStatement':
      return declaresInStatements(node.body, name)
    case 'StaticBlock':
      return declaresInStatements(node.body, name) || declaresVar(node, name)
    case 'ForStatement':
    case 'ForInStatement':
    case 'ForOfStatement':
      return declaresInStatements([node.init ?? node.left], name)
    case 'CatchClause':
      return declaresInPattern(node.param, name)
    case 'SwitchStatement':
      return declaresInStatements(
        node.cases.flatMap((switchCase: AstNode) => switchCase.consequent),
        name
      )
    case 'ClassDeclaration':
    case 'ClassExpression':
      return node.id?.name === name
    case 'TSModuleDeclaration':
      return (
        node.body?.type === 'TSModuleBlock' &&
        (declaresInStatements(node.body.body, name) || declaresVar(node.body, name))
      )
    case 'TSEnumDeclaration':
      return (node.members ?? node.body.members).some(
        (member: AstNode) => (member.id.name ?? member.id.value) === name
      )
    default:
      return (
        (node.type === 'FunctionExpression' && node.id?.name === name) ||
        node.params.some((param: AstNode) => declaresInPattern(param, name)) ||
        (node.body?.type === 'BlockStatement' &&
          (declaresInStatements(node.body.body, name) || declaresVar(node.body, name)))
      )
  }
}

function declaresInPattern(pattern: AstNode | null | undefined, name: string): boolean {
  switch (pattern?.type) {
    case 'Identifier':
      return pattern.name === name
    case 'ObjectPattern':
      return pattern.properties.some((property: AstNode) =>
        declaresInPattern(property.type === 'RestElement' ? property : property.value, name)
      )
    case 'ArrayPattern':
      return pattern.elements.some((element: AstNode | null) => declaresInPattern(element, name))
    case 'RestElement':
      return declaresInPattern(pattern.argument, name)
    case 'AssignmentPattern':
      return declaresInPattern(pattern.left, name)
    case 'TSParameterProperty':
      return declaresInPattern(pattern.parameter, name)
    default:
      return false
  }
}

/**
 * Whether one of the statements declares `name`, `var` is left to `declaresVar` as it is hoisted
 */
function declaresInStatements(statements: AstNode[], name: string): boolean {
  return statements.some(statement => {
    const declaration = statement.type.startsWith('Export')
      ? (statement.declaration ?? statement)
      : statement
    switch (declaration.type) {
      case 'VariableDeclaration':
        return (
          declaration.kind !== 'var' &&
          declaration.declarations.some((declarator: AstNode) =>
            declaresInPattern(declarator.id, name)
          )
        )
      case 'FunctionDeclaration':
      case 'TSDeclareFunction':
      case 'ClassDeclaration':
      case 'TSEnumDeclaration':
      case 'TSModuleDeclaration':
      case 'TSImportEqualsDeclaration':
        return declaration.id?.name === name
      default:
        return false
    }
  })
}

/**
 * Whether `name` is declared with `var` anywhere in `node`, up to the next scope it is hoisted to
 */
function declaresVar(node: AstNode, name: string): boolean {
  if (node.type === 'VariableDeclaration') {
    return (
      node.kind === 'var' &&
      node.declarations.some((declarator: AstNode) => declaresInPattern(declarator.id, name))
    )
  }
  return getChildren(node).some(
    child =>
      !isFunction(child) &&
      child.type !== 'StaticBlock' &&
      child.type !== 'TSModuleDeclaration' &&
      declaresVar(child, name)
  )
}

function getVariableDeclarationIdFrom(parent: AstNode | undefined) {
  if (parent?.type !== 'VariableDeclarator') {
    return null
  }
  return parent.id as TSESTree.Identifier | TSESTree.ObjectPattern
}

type VariableIdPair = {
  key: string | null
  value: string | null
}

function parseVariableId(node: TSESTree.Identifier | TSESTree.ObjectPattern): VariableIdPair[] {
  if (node.type === 'Identifier') {
    // Identifier
    // e.g `const i18n = useI18n()`
    // [{ key: 'i18n', value: null }]
    return [{ key: node.name, value: null }]
  } else {
    // ObjectPattern
    // e.g `const { t, d: datetime } = useI18n()`
    // [{ key: 't', value: 't' }, { key: 'd', value: 'datetime' }]
    const props = node.properties.filter(
      // ignore RestElement
      prop => prop.type === 'Property'
    ) as TSESTree.Property[]
    const pairs = [] as { key: string | null; value: string | null }[]
    for (const prop of props) {
      if (prop?.key.type === 'Identifier' && prop?.value.type === 'Identifier') {
        pairs.push({ key: prop.key.name, value: prop.value.name })
      }
    }
    return pairs
  }
}

function parseReturnStatement(node: TSESTree.ReturnStatement | null): VariableIdPair[] {
  const pairs = [] as VariableIdPair[]
  if (node == null || node.argument == null) {
    return pairs
  }

  if (node.argument.type === 'ObjectExpression') {
    // ObjectExpression
    for (const prop of node.argument.properties) {
      if (prop.type === 'Property') {
        if (prop.key.type === 'Identifier' && prop.value.type === 'Identifier') {
          // Identifier
          // e.g `return { t, d: datetime }`
          // [{ key: 't', value: 't' }, { key: 'd', value: 'datetime' }]
          pairs.push({ key: prop.key.name, value: prop.value.name })
        } else if (
          prop.key.type === 'Identifier' &&
          prop.value.type === 'MemberExpression' &&
          prop.value.object.type === 'Identifier' &&
          prop.value.property.type === 'Identifier'
        ) {
          // MemberExpression
          // e.g `return { t: i18n.t }`
          // [{ key: 't', value: 'i18n.t' }]
          pairs.push({
            key: prop.key.name,
            value: `${prop.value.object.name}.${prop.value.property.name}`
          })
        }
      }
    }
    return pairs
  } else if (node.argument.type === 'Identifier') {
    // Identifier
    // e.g `return i18n`
    return pairs
  } else {
    // other AST Nodes
    return pairs
  }
}

function resolveIdentifier(
  localVariables: VariableIdPair[],
  returnVariable: VariableIdPair[]
): TranslationDirectiveResolveIndetifier | null {
  if (returnVariable.length === 0) {
    // for `<script setup>`
    const variable = localVariables.find(pair => pair.key === 't')
    if (variable && variable.value) {
      return { type: 'identifier', key: variable.value }
    }
    const identifierOnly = localVariables.find(pair => pair.value === null)
    if (identifierOnly && identifierOnly.key) {
      return { type: 'object', key: identifierOnly.key, style: 'script-setup' }
    }
    return null
  } else {
    // for `setup() {}` hook
    const variable = localVariables.find(pair => pair.key === 't')
    if (variable && variable.value) {
      const returnVar = returnVariable.find(pair => pair.value === variable.value)
      if (returnVar && returnVar.key) {
        return { type: 'identifier', key: returnVar.key }
      }
    }
    const identifierOnly = localVariables.find(pair => pair.value === null)
    if (identifierOnly && identifierOnly.key) {
      const targetKey = identifierOnly.key
      const returnVar = returnVariable.find(pair => pair.value?.startsWith(targetKey))
      if (returnVar && returnVar.key) {
        return { type: 'object', key: returnVar.key, style: 'setup-hook' }
      }
    }
    return null
  }
}
