import { readFile, validateSyntax } from '../utils'
import { generate } from '../../src/js'

test('simple', async () => {
  const { source } = await readFile('./fixtures/codegen/simple.js')
  const { code, map } = generate(source, {
    sourceMap: true,
    env: 'development'
  })

  expect(validateSyntax(code)).toBe(true)
  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('unhandling', async () => {
  const { source } = await readFile('./fixtures/codegen/unhanding.js')
  const { code, map } = generate(source, {
    sourceMap: true,
    env: 'development'
  })

  expect(validateSyntax(code)).toBe(true)
  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('force stringify', async () => {
  const { source } = await readFile('./fixtures/codegen/unhanding.js')
  const { code, map } = generate(source, {
    sourceMap: true,
    env: 'development',
    forceStringify: true
  })

  expect(validateSyntax(code)).toBe(true)
  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('complex', async () => {
  const { source } = await readFile('./fixtures/codegen/complex.js')
  const { code, map } = generate(source, {
    sourceMap: true,
    env: 'development'
  })

  expect(validateSyntax(code)).toBe(true)
  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('bare', async () => {
  const { source } = await readFile('./fixtures/bare.js')
  const { code, map } = generate(source, {
    type: 'bare',
    sourceMap: true,
    env: 'development'
  })

  expect(validateSyntax(`export default \n${code}`)).toBe(true)
  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('array basic', async () => {
  const { source } = await readFile('./fixtures/codegen/array-basic.js')
  const { code, map } = generate(source, {
    type: 'sfc',
    sourceMap: true,
    env: 'development'
  })

  expect(validateSyntax(code)).toBe(true)
  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('array mixed', async () => {
  const { source } = await readFile('./fixtures/codegen/array-mix.js')
  const { code, map } = generate(source, {
    type: 'sfc',
    sourceMap: true,
    env: 'development'
  })

  expect(validateSyntax(code)).toBe(true)
  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('invalid message syntax', async () => {
  const { source } = await readFile('./fixtures/codegen/invalid-message.js')

  const errors = [] as any
  const { code, map } = generate(source, {
    type: 'bare',
    sourceMap: true,
    env: 'development',
    onError(msg, extra) {
      errors.push(Object.assign({ msg }, extra || {}))
    }
  })

  expect(errors).toMatchSnapshot('errors')
  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('html tag in message', async () => {
  const { source } = await readFile('./fixtures/codegen/html.js')

  const errors = [] as any
  const { code } = generate(source, {
    type: 'bare',
    escapeHtml: true,
    env: 'development',
    onError(msg, extra) {
      errors.push(Object.assign({ msg }, extra || {}))
    }
  })

  expect(errors).toMatchSnapshot('errors')
  expect(code).toMatchSnapshot('code')
})

test('no export default with object', async () => {
  const { source } = await readFile('./fixtures/codegen/no-export-default-with-object.js')
  function doGenerate() {
    generate(source, {
      sourceMap: true,
      env: 'development'
    })
  }

  expect(doGenerate).toThrowError(
    `You need to define an object as the locale message with 'export default'.`
  )
})

describe(`'allowDynamic' option`, () => {
  test('no export default', async () => {
    const { source } = await readFile('./fixtures/codegen/no-export-default.js')
    function doGenerate() {
      generate(source, {
        allowDynamic: true,
        sourceMap: true,
        env: 'development'
      })
    }

    expect(doGenerate).toThrowError(
      `You need to define 'export default' that will return the locale messages.`
    )
  })

  test('no generate', async () => {
    const { source } = await readFile('./fixtures/codegen/allow-dynamic.js')
    const { code, ast } = generate(source, {
      allowDynamic: true,
      sourceMap: true,
      env: 'development'
    })

    expect(validateSyntax(code)).toBe(true)
    expect(code).toBe(source)
    expect(ast).toMatchSnapshot()
  })

  test('generate', async () => {
    const { source } = await readFile('./fixtures/codegen/export-default-with-object.js')
    const { code, map } = generate(source, {
      allowDynamic: true,
      sourceMap: true,
      env: 'development'
    })

    expect(validateSyntax(code)).toBe(true)
    expect(code).toMatchSnapshot('code')
    expect(map).toMatchSnapshot('map')
  })
})

test('include function', async () => {
  const { source } = await readFile('./fixtures/codegen/functions.js')
  const { code, map } = generate(source, {
    sourceMap: true,
    env: 'development'
  })

  expect(code).toMatchSnapshot('code')
  expect(map).toMatchSnapshot('map')
})

test('AST code generation', async () => {
  const { source } = await readFile('./fixtures/codegen/simple.js')
  const { code } = generate(source, {
    jit: true,
    env: 'production'
  })

  expect(validateSyntax(code)).toBe(true)
  expect(code).toMatchSnapshot('code')
})

test('export default with parentheses', () => {
  const { code } = generate(`export default ({ hello: ('hello') })`, { env: 'development' })
  expect(validateSyntax(code)).toBe(true)
  expect(code).toContain('_normalize(["hello"])')
})

describe(`'transformImport' option`, () => {
  const transformImport = (source: string, isMessages: boolean) =>
    `${source}?${isMessages ? 'messages' : 'other'}`

  test.each([
    ['export default { ...shared }', 'messages'],
    ['export default { shared }', 'messages'],
    ['export default { common: { list: [{ shared }] } }', 'messages'],
    ["export default { shared: 'a message' }", 'other'],
    ['export default { ...shared, max: shared.max }', 'other'],
    ['const config = { ...shared }\nexport default { max: config.max }', 'other'],
    ['const config = { shared }\nexport default { max: config.shared.max }', 'other'],
    ['export default () => ({ ...shared })', 'messages'],
    ['export default async function () { return { ...shared } }', 'messages'],
    ['export default async () => ({ ...(await shared) })', 'messages'],
    ['export default () => { const { max } = { ...shared }; return { max } }', 'other'],
    ['export default url => { if (url) return { ...shared }; return {} }', 'messages'],
    ['export default url => ({ ...(url ? shared : {}) })', 'messages'],
    ['export default () => { try { return load() } catch { return shared } }', 'messages'],
    ['export default () => { if (shared.max) return { ...shared }; return {} }', 'other'],
    ['export default urls => { for (const url of urls) return { ...shared, url } }', 'messages'],
    ['export default url => { a: { if (url) break a; return shared } return {} }', 'messages'],
    ['export default enabled => ({ ...(enabled && shared) })', 'messages'],
    ['export default messages => ({ ...(shared && messages) })', 'other'],
    [
      'export default () => { const get = () => { return shared }; return { a: get().a } }',
      'other'
    ],
    // through other variables
    ['const common = { ...shared }\nexport default { ...common }', 'messages'],
    ['export default () => { const a = { ...shared }; const b = { ...a }; return b }', 'messages'],
    ['export default () => { const a = { ...shared }; const b = { ...a }; return b.max }', 'other'],
    ['const max = () => a.max\nconst a = { ...shared }\nexport default { ...a, max }', 'other'],
    ['export const config = { ...shared }\nexport default { ...config }', 'other'],
    ['var a = { ...b, ...shared }\nvar b = { ...a }\nexport default {}', 'other'],
    ['var a = { ...b, ...shared }\nvar b = { ...a }\nexport default { ...a }', 'messages'],
    ['var a = { ...b, ...shared }\nvar b = { ...a }\nexport default { ...a, max: b.max }', 'other'],
    // the parameter is not the import
    ["export default { ...shared, named: shared => shared.named('name') }", 'messages'],
    ['export default { ...shared, named: ({ named }) => named(shared.name) }', 'other']
  ])('%s', (messages, usage) => {
    const { code } = generate(
      `import shared from './shared.json' with { type: 'json' }\n${messages}`,
      { allowDynamic: true, transformImport }
    )
    expect(code).toContain(`import shared from "./shared.json?${usage}" with { type: 'json' }\n`)
  })

  test('changes only default imports', () => {
    const imports = `import { a } from './a.json'
import * as b from './b.json'
import c, { d } from './c.json'
import './e.json'`
    const { code } = generate(`${imports}\nexport default { a, b, c, d }`, { transformImport })
    expect(code).toContain(imports)
  })

  test.each([
    ['{ default as shared }', './shared.json?messages'],
    ["{ 'default' as shared }", './shared.json?messages'],
    ['{ shared }', './shared.json']
  ])('import %s', (specifiers, source) => {
    const { code } = generate(
      `import ${specifiers} from "./shared.json"\nexport default { ...shared }`,
      { transformImport }
    )
    expect(code).toContain(`import ${specifiers} from "${source}"\n`)
  })

  test.each(["type: 'text'", "type: 'bytes'", "a: 'json'"])('does not change { %s }', attribute => {
    const statement = `import shared from './shared.json' with { ${attribute} }\n`
    const { code } = generate(`${statement}export default { shared }`, { transformImport })
    expect(code).toContain(statement)
  })

  test('changes the imports of a function', () => {
    const { code } = generate(
      `/* 日本語 🎉 */ import a from './a.json'
import b from './b.json'
export default () => ({ ...a, b: b.b })`,
      { allowDynamic: true, transformImport }
    )
    expect(code).toBe(`/* 日本語 🎉 */ import a from "./a.json?messages"
import b from "./b.json?other"
export default () => ({ ...a, b: b.b })`)
  })

  test('returns the source map of a function only if no import changes', () => {
    const inSourceMap = {
      version: '3',
      file: 'a.js',
      sources: ['a.ts'],
      names: [],
      mappings: 'AAAA'
    }
    const source = "import a from './a.json'\nexport default () => ({ ...a })"
    const options = { allowDynamic: true, inSourceMap }
    expect(generate(source, options).map).toBe(inSourceMap)
    expect(generate(source, { ...options, transformImport }).map).toBeUndefined()
  })
})
