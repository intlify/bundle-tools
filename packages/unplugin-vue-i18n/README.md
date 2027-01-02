# @intlify/unplugin-vue-i18n

[![Lint](https://github.com/intlify/bundle-tools/actions/workflows/lint.yml/badge.svg)](https://github.com/intlify/bundle-tools/actions/workflows/lint.yml)
[![Test](https://github.com/intlify/bundle-tools/actions/workflows/test.yml/badge.svg)](https://github.com/intlify/bundle-tools/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/@intlify/unplugin-vue-i18n.svg?color=yellow)](https://www.npmjs.com/package/@intlify/unplugin-vue-i18n)

unplugin for Vue I18n

<!-- eslint-disable markdown/no-missing-label-refs -->

## 🌟 Features

- i18n resource pre-compilation
- i18n custom block
  - i18n resource definition
  - i18n resource importing
  - Locale of i18n resource definition
  - Locale of i18n resource definition for global scope
  - i18n resource formatting
- Locale message tree-shaking (remove unused message keys)

## 💿 Installation

```sh
npm i @intlify/unplugin-vue-i18n
```

<details>
<summary>Vite</summary><br>

```ts
// vite.config.ts
import VueI18nPlugin from '@intlify/unplugin-vue-i18n/vite'

export default defineConfig({
  plugins: [
    VueI18nPlugin({
      /* options */
    })
  ]
})
```

<br></details>

<details>
<summary>Webpack</summary><br>

```ts
const VueI18nPlugin = require('@intlify/unplugin-vue-i18n/webpack')

// webpack.config.js
module.exports = {
  /* ... */
  plugins: [
    VueI18nPlugin({
      /* options */
    })
  ]
}
```

<br></details>

<details>
<summary>Nuxt</summary><br>

```ts
// nuxt.config.ts
import { defineNuxtConfig } from 'nuxt'
import VueI18nPlugin from '@intlify/unplugin-vue-i18n'

export default defineNuxtConfig({
  vite: {
    plugins: [
      VueI18nPlugin.vite({
        /* options */
      })
    ]
  },
  // When using Webpack
  // builder: '@nuxt/webpack-builder',
  webpack: {
    plugins: [
      VueI18nPlugin.webpack({
        /* options */
      })
    ]
  }
})
```

<br></details>

## 🚀 Usage

### locale messages pre-compilation

Since `vue-i18n@v9.x`, the locale messages are handled with message compiler, which transform them to javascript functions or AST objects after compiling, so these can improve the performance of the application.

If you want to maximize the performance of vue-i18n, we recommend using unplugin-vue-i18n for locale messages.

### i18n custom block

The below example that `examples/vite/src/App.vue` have `i18n` custom block:

```vue
<template>
  <form>
    <label>{{ t('language') }}</label>
    <select v-model="locale">
      <option value="en">en</option>
      <option value="ja">ja</option>
    </select>
  </form>
  <p>{{ t('hello') }}</p>
  <Banana />
</template>

<script>
import { useI18n } from 'vue-i18n'
import Banana from './Banana.vue'

export default {
  name: 'App',
  components: {
    Banana
  },
  setup() {
    const { t, locale } = useI18n({
      inheritLocale: true,
      useScope: 'local'
    })
    return { t, locale }
  }
}
</script>

<i18n>
{
  "en": {
    "language": "Language",
    "hello": "hello, world!"
  },
  "ja": {
    "language": "言語",
    "hello": "こんにちは、世界！"
  }
}
</i18n>
```

### Locale Messages formatting

You can be used by specifying the following format in the `lang` attribute:

- json (default)
- yaml
- yml
- json5

example `yaml` format:

```vue
<i18n lang="yaml">
en:
  hello: 'Hello World!'
ja:
  hello: 'こんにちは、世界！'
</i18n>
```

### Static bundle importing

unplugin-vue-i18n allows you to statically bundle i18n resources such as `json` or `yaml` specified by the [`include` option](#include) of the plugin described below as locale messages with the `import` syntax.

In this case, only one i18n resource can be statically bundled at a time with `import` syntax, so the these code will be redundant for multiple locales.

```js
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'
/*
 * The i18n resources in the path specified in the plugin `include` option can be read
 * as vue-i18n optimized locale messages using the import syntax
 */
import en from './src/locales/en.json'
import ja from './src/locales/ja.yaml'
import fr from './src/locales/fr.json5'

const i18n = createI18n({
  locale: 'en',
  messages: {
    en,
    ja,
    fr
  }
})

const app = createApp()
app.use(i18n).mount('#app')
```

unplugin-vue-i18n can use the bundler virtual mechanism to import all locales at once, using the special identifier `@intlify/unplugin-vue-i18n/messages`, as the bellow:

```js
import { createApp } from 'vue'
import { createI18n } from 'vue-i18n'
/*
 * All i18n resources specified in the plugin `include` option can be loaded
 * at once using the import syntax
 */
import messages from '@intlify/unplugin-vue-i18n/messages'

const i18n = createI18n({
  locale: 'en',
  messages
})

const app = createApp()
app.use(i18n).mount('#app')
```

Change your vite.config.ts file accordingly to import all the files from locales folder on the root. Change `'./src/locales/**'` to path of your locales.

```ts
// vite.config.ts
import VueI18nPlugin from '@intlify/unplugin-vue-i18n/vite'
import path from 'path'

export default defineConfig({
  plugins: [
    VueI18nPlugin({
      include: [path.resolve(__dirname, './src/locales/**')]
    })
  ]
})
```

unplugin-vue-i18n will automatically merge locale files into `@intlify/unplugin-vue-i18n/messages`. This allows locales to be split across multiple files, for example `src/locales/fruits/en.json` and `src/locales/vegetables/en.json`.

> [!NOTE]
> On v11, `@intlify/unplugin-vue-i18n/messages` bundles JSON and YAML resources only. JS / TS resources under `include` are left out of it, and the plugin warns about them. v12 bundles JS / TS resources too.

To load JS / TS resources at once on v11, import them directly, or collect them with `import.meta.glob`:

```ts
const modules = import.meta.glob('./src/locales/*.{ts,js}', { eager: true, import: 'default' })
const messages = Object.fromEntries(
  Object.entries(modules).map(([path, m]) => [path.replace(/^.*\/|\.[jt]s$/g, ''), m])
)
```

### Types

If you want type definition of `@intlify/unplugin-vue-i18n/messages`, add `unplugin-vue-i18n/messages` to `compilerOptions.types` of your tsconfig:

```json
{
  "compilerOptions": {
    "types": ["@intlify/unplugin-vue-i18n/messages"]
  }
}
```

### Locale message tree-shaking

unplugin-vue-i18n can statically analyze your application code to detect which locale message keys are used via `t()`, `$t()`, `v-t` directive, `<i18n-t>` component, etc., and remove unused keys from the production bundle.

This is useful for large applications with many locale message keys where only a subset is actually used.

```ts
// vite.config.ts
import VueI18nPlugin from '@intlify/unplugin-vue-i18n/vite'
import path from 'path'

export default defineConfig({
  plugins: [
    VueI18nPlugin({
      include: [path.resolve(__dirname, './src/locales/**')],
      treeShaking: true
    })
  ]
})
```

With advanced options:

```ts
VueI18nPlugin({
  include: [path.resolve(__dirname, './src/locales/**')],
  treeShaking: {
    // Keys to always keep (glob patterns)
    safelist: ['errors.*', 'validation.**'],
    // Strategy when dynamic keys like t(variable) are detected
    // 'keep-all' (default): disable tree-shaking, keep all keys
    // 'ignore': continue tree-shaking despite dynamic keys
    dynamicKeyStrategy: 'keep-all'
  }
})
```

The following keys are kept:

- Keys that are passed to `t()`, `tc()`, `te()` (also `$t()`, `$tc()`, `$te()`), to the `v-t` directive, or to `keypath` of the `<i18n-t>` component. `tm()` keeps all keys below its key
- Keys that are in your source files as a string, because they can reach `t()` through a variable. For example, `'menu.home'` in `const items = [{ label: 'menu.home' }]`. If the string has a dot, all keys below it are kept, too. This also goes for a key in a longer string, such as `'$t:menu.home'`
- Keys that match a string that your source files put together, if it starts with a fixed text of at least 2 characters. For example, `` `error.${code}` `` and `'error.' + code` keep all keys that start with `error.`
- Keys that other messages link to, such as `menu.home` in `@:menu.home` and in `linked('menu.home')`. This is for the messages in `<i18n>` blocks and in the files of `include`
- Keys that match `safelist`

Files in other formats, such as a JSON file with the titles of a menu, can also be in `scanPatterns`. The words and the quoted strings in them are taken as keys.

A locale file can have the messages of all locales (`{ "en": { ... }, "ja": { ... } }`), or only a part of the messages of a locale, such as `{ "save": "Save" }` in `en/common.json` for the key `common.save`. A message in such a file is kept if a key in use ends with its path in the file, without the locale. If a key stands for all messages of a file, such as `tm('menu')` or ``t(`menu.${name}`)``, the path of the file must have its name: `en/menu.json` or `menu/en.json`. If the plugin cannot tell what a file is for, it keeps all of its messages and warns about it.

A key that is only known at runtime, such as in `t(variable)` or ``t(`error.${code}`)``, and in a message with `@:{name}`, is a dynamic key. A function that passes a key on also has one, such as `const translate = key => t(key)`. By default (`dynamicKeyStrategy: 'keep-all'`), a single dynamic key disables tree-shaking, and the plugin warns about it with the name of the file. As most large applications have some dynamic keys, set `dynamicKeyStrategy: 'ignore'` to remove unused keys from them.

> [!NOTE]
> Tree-shaking only runs in production builds. With Vite, this is a build with `NODE_ENV=production`, which `vite build` sets by default, and never the dev server. With webpack, it is every `mode` other than `development`, also on its dev server. Otherwise, all keys are preserved.

> [!NOTE]
> If no source files match `scanPatterns`, or a source file or a file of `include` cannot be read, all keys are preserved, and the plugin warns about it.

> [!NOTE]
> Tree-shaking currently supports JSON and YAML locale files for global scope. Component-scoped `<i18n>` blocks (without `global` attribute) and JS/TS locale files are not tree-shaken.

> [!WARNING]
> The plugin cannot find the following keys, so make sure to add them to `safelist`:
>
> - With `dynamicKeyStrategy: 'ignore'`, keys that are not in your source files, such as those that come from a server
> - Dynamic keys of a function that gets `t()` under another name, such as `translate` in `const getColumns = translate => [translate(variable)]`, which is called with `getColumns(t)`
> - Keys that are only used in `node_modules`
> - Keys that only messages outside of `include` link to, such as those in the file of `<i18n src="./messages.json">`, or those that come from a server
> - Keys of messages that are read without these functions, such as with `getLocaleMessage('en').menu.home`

## 📦 Automatic bundling

### For Vue I18n

As noted [here](https://vue-i18n.intlify.dev/guide/installation.html#explanation-of-different-builds), NPM provides many different builds of Vue I18n.

This plugin will automatically select and bundle Vue I18n build according to the following behavior:

- development: `vue-i18n.esm-bundler.js`
- production: `vue-i18n.runtime.esm-bundler.js`

About details, See the [here](https://vue-i18n.intlify.dev/guide/advanced/optimization.html#improve-performance-and-reduce-bundle-size-with-runtime-build-only)

## 🔧 Options

### `include`

- **Type:** `string | string[] | undefined`
- **Default:** `undefined`

  A [picomatch](https://github.com/micromatch/picomatch) pattern, or array of patterns, you can specify a path to pre-compile i18n resources files. The extensions of i18n resources to be precompiled are as follows:

  ```md
  - json
  - json5
  - yaml
  - yml
  - js
  - ts
  ```

  If nothing is specified for this option, i.e. `undefined`, nothing is done to the resource in the above format.

> [!WARNING] > `json` resources matches this option, it will be handled **before the internal json plugin of bundler, and will not be processed afterwards**, else the option doesn't match, the bundler side will handle.

> [!WARNING] > `yaml` resources don't support multi documentation with `|`, alias with `&` and `*`, tags with `! `, `@`, etc. Only simple data structures.

> [!WARNING] > `js` and `ts` resources are set **simple export (`export default`) as locale messages object, as default**.

```js
export default {
  hello: 'Hello, {name}!'
  // ...
}
```

If you need to use programmatically dynamic resource construction, you would be enable `allowDynamic` option. about details, see the section.

> [!WARNING]
> If you use the `js` and `ts` resources formats, set the paths, so your application code is not targeted. We recommend that resources be isolated from the application code.

### `module`

- **Type:** `string`
- **Default:** `'vue-i18n'`

  > [!NOTE]
  > This options is supported from v5.1.0, and works with vue-i18n v10 and later.

  Bundle target vue-i18n module. You can specify either `‘vue-i18n’` or `‘petite-vue-i18n’`.

  The default is `'vue-i18n'`, and the following installed in node_modules will be bundled.
  - development: `vue-i18n.esm-bundler.js`
  - production: `vue-i18n.runtime.esm-bundler.js`

  In the case of `‘petite-vue-i18n’`, the following installed in node_modules will be bundled.
  - development: `petite-vue-i18n.esm-bundler.js`
  - production: `petite-vue-i18n.runtime.esm-bundler.js`

  If you are using petite-vue-i18n, you will need to set this value.

### `strictMessage`

- **Type:** `boolean`
- **Default:** `true`

  Strictly checks that the locale message does not contain html tags.

  If html tags are included, an error is thrown.

  If you would not the error to be thrown, you can work around it by setting it to `false`, but **it means that the locale message might cause security problems with XSS**.

  In that case, we recommend setting the `escapeHtml` option to `true`.

### `escapeHtml`

- **Type:** `boolean`
- **Default:** `false`

  Whether to escape html tags if they are included in the locale message.

  If `strictMessage` is disabled by `false`, we recommend this option be enabled.

### `allowDynamic`

- **Type:** `boolean`
- **Default:** `false`

  Whether or not programmatically dynamic resource construction for `js` or `ts` resource format.

  In this case, you need to export the function with `export default` and construct the resource with the function:

  ```js
  import resources from './locales/all.json'

  export default async function loadResource(url) {
    const res = await import(url).then(r => r.default || r)
    return { ...resources, ...res }
  }
  ```

  If you fetch some resources from the backend, the data **must be pre-compiled** for production. exmaple is [here](https://github.com/intlify/vue-i18n-next/tree/master/examples/backend).

### `jitCompilation`

- **Type:** `boolean`
- **Default:** `true`

> [!IMPORTANT]
> 'jitCompilation' option is deprected in v5.
> This option will be supported with vue-i18n until v9 latest version.

Whether locale mesages should be compiled by JIT (Just in Time) compilation with vue-i18n's message compiler.

JIT compilation has been supported since vue-i18n v9.3. This means that since v9 was released until now, the message compiler compiles to executable JavaScript code, however it did not work in the CSP environment. Also, since this was an AOT (Ahead of Time) compilation, it was not possible to dynamically retrieve locale messages from the back-end Database and compose locale mesages with programatic.

> [!WARNING]
> Enabling JIT compilation causes the message compiler to generate AST objects for locale mesages instead of JavaScript code. If you pre-compile locale messages with a tool such as the [Intlify CLI](https://github.com/intlify/cli) and import them dynamically, you need to rebuild that resource.

About JIT compilation, See [here](https://vue-i18n.intlify.dev/guide/advanced/optimization.html#jit-compilation)

### `dropMessageCompiler`

- **Type:** `boolean`
- **Default:** `false`

Whether to tree-shake message compiler when we will be bundling.

If do you will use this option, you need to enable `jitCompilation` option.

> [!NOTE]
> After v5 or later, this option can be set with or without `jitCompilation`.

> [!NOTE]
> This option works with vue-i18n v9.3 and later.

> [!WARNING]
> If you enable this option, **you should check resources in your application are pre-compiled with this plugin.** If you will be loading resources dynamically from the back-end via the API, enabling this option do not work because there is not message compiler.

### `ssr`

- **Type:** `boolean`
- **Default:** `false`

  Whether to bundle vue-i18n module for SSR at build time

> [!NOTE]
> This option works with vue-i18n v9.4 and later.

### `runtimeOnly`

- **Type:** `boolean`
- **Default:** `true`

  Whether or not to automatically use Vue I18n **runtime-only** in production build, set `vue-i18n.runtime.esm-bundler.js` in the `vue-i18n` field of bundler config, the below:

  ```md
  - vite config: `resolve.alias`
  - webpack config: `resolve.alias`
  ```

  If `false` is specified, Vue I18n (vue-i18n) package.json `module` field will be used.

  For more details, See [here](#-automatic-bundling)

### `compositionOnly`

- **Type:** `boolean`
- **Default:** `true`

  Whether to make vue-i18n API only composition API. **By default the legacy API is tree-shaken.**

  For more details, See [here](https://vue-i18n.intlify.dev/guide/advanced/optimization.html#reduce-bundle-size-with-feature-build-flags)

### `fullInstall`

- **Type:** `boolean`
- **Default:** `true`

  Whether to install the full set of APIs, components, etc. provided by Vue I18n. By default, all of them will be installed.

  If `false` is specified, **buld-in components and directive will not be installed in vue and will be tree-shaken.**

  For more details, See [here](https://vue-i18n.intlify.dev/guide/advanced/optimization.html#reduce-bundle-size-with-feature-build-flags)

### `forceStringify`

- **Type:** `boolean`
- **Default:** `false`

  Whether pre-compile number and boolean values as message functions that return the string value.

  For example, the following json resources:

  ```json
  {
    "trueValue": true,
    "falseValue": false,
    "nullValue": null,
    "numberValue": 1
  }
  ```

  after pre-compiled (development):

  ```js
  export default {
    trueValue: (() => {
      const fn = ctx => {
        const { normalize: _normalize } = ctx
        return _normalize(['true'])
      }
      fn.source = 'true'
      return fn
    })(),
    falseValue: (() => {
      const fn = ctx => {
        const { normalize: _normalize } = ctx
        return _normalize(['false'])
      }
      fn.source = 'false'
      return fn
    })(),
    nullValue: (() => {
      const fn = ctx => {
        const { normalize: _normalize } = ctx
        return _normalize(['null'])
      }
      fn.source = 'null'
      return fn
    })(),
    numberValue: (() => {
      const fn = ctx => {
        const { normalize: _normalize } = ctx
        return _normalize(['1'])
      }
      fn.source = '1'
      return fn
    })()
  }
  ```

### `defaultSFCLang`

- **Type:** `string`
- **Default:** `'json'`

  Specify the content for all your inlined `i18n` custom blocks on your `SFC`.

  `defaultSFCLang` must have one of the following values:

  ```md
  - json
  - json5
  - yaml
  - yml
  ```

  On inlined `i18n` custom blocks that have specified the `lang` attribute, the `defaultSFCLang` is not applied.

  For example, with `defaultSFCLang: "yaml"` or `defaultSFCLang: "yml"`, this custom block:

  <!-- prettier-ignore -->
  ```html
  <i18n lang="yaml">
  en:
    hello: Hello
  es:
    hello: Hola
  </i18n>
  ```

  and this another one, are equivalent:

  <!-- prettier-ignore -->
  ```html
  <i18n>
  en:
    hello: Hello
  es:
    hello: Hola
  </i18n>
  ```

### `globalSFCScope`

- **Type:** `boolean`
- **Default:** `undefined`

  Whether to include all `i18n` custom blocks on your `SFC` on `global` scope.

  If `true`, it will be applied to all inlined `i18n` or `imported` custom blocks.

  **Warning**: beware enabling `globalSFCScope: true`, all `i18n` custom blocks in all your `SFC` will be on `global` scope.

  For example, with `globalSFCScope: true`, this custom block:

  <!-- prettier-ignore -->
  ```html
  <i18n lang="yaml" global>
  en:
    hello: Hello
  es:
    hello: Hola
  </i18n>
  ```

  and this another one, are equivalent:

  <!-- prettier-ignore -->
  ```html
  <i18n lang="yaml">
  en:
    hello: Hello
  es:
    hello: Hola
  </i18n>
  ```

  You can also use `defaultSFCLang: "yaml"`, following with previous example, this another is also equivalent to previous ones:

  <!-- prettier-ignore -->
  ```html
   <i18n>
  en:
    hello: Hello
  es:
    hello: Hola
  </i18n>
  ```

### `useClassComponent`

- **Type:** `boolean`
- **Default:** `false`

  This option that to use i18n custom blocks in `vue-class-component`.

  > [!IMPORTANT] > `useClassComponent` option is deprecated in v5.
  > This option will be supported with vue-i18n until v9 latest version.

### `onlyLocales`

- **Type:** `string | string[]`
- **Default:** `[]`

  By using it you can exclude from the bundle those localizations that are not specified in this option.

  In `@intlify/unplugin-vue-i18n/messages`, the locale of a file is its name: `['en']` also leaves out `en-US.json`.

### `treeShaking`

- **Type:** `boolean | TreeShakingOptions`
- **Default:** `false`

  Enable locale message tree-shaking to remove unused message keys from the production bundle. The plugin statically analyzes your source files to detect which keys are used via `t()`, `$t()`, `tc()`, `te()`, `tm()`, `v-t` directive, `<i18n-t>` component, etc., and removes keys that are not referenced. See [Locale message tree-shaking](#locale-message-tree-shaking) for the keys that are kept.

  When set to `true`, default options are used. You can also pass an object for fine-grained control:

  ```ts
  interface TreeShakingOptions {
    /**
     * Message key patterns to always keep (never tree-shake).
     * Supports glob-like patterns.
     * `*` matches a single level, `**` matches multiple levels.
     * @example ['errors.*', 'validation.**']
     */
    safelist?: string[]
    /**
     * Strategy when dynamic key usage (e.g., t(variable)) is detected.
     * - 'keep-all': Disable tree-shaking and keep all keys (safe default).
     * - 'ignore': Continue tree-shaking despite dynamic keys. Keys that are in the source files as a string are kept,
     *   and others need `safelist`.
     * @default 'keep-all'
     */
    dynamicKeyStrategy?: 'keep-all' | 'ignore'
    /**
     * Glob patterns for source files to scan for used message keys.
     * If they match no files, all keys are preserved.
     * @default ['${projectRoot}/src/**\/*.{vue,ts,js,tsx,jsx}']
     */
    scanPatterns?: string[]
  }
  ```

  **Supported scope:**
  - Global locale files (JSON/YAML matched by `include` option)
  - SFC `<i18n global>` custom blocks

  **Not supported (keys are always preserved):**
  - Component-scoped `<i18n>` custom blocks (without `global` attribute)
  - JS/TS locale files

> [!NOTE]
> Tree-shaking only runs in production builds.

### `useVueI18nImportName` (Experimental)

- **Type:** `boolean`
- **Default:** `false`

  Whether to use the import name of `petite-vue-i18n` with the same import name as vue-i18n (`import { xxx } from 'vue-i18n'`).

  This option allows a smooth migration from `petite-vue-i18n` to `vue-i18n` and allows progressive enhacement.

  > [!IMPORTANT] > `useVueI18nImportName` option is deprecated in v5.
  > This option will be supported with vue-i18n until v9 latest version.

### `optimizeTranslationDirective`

- **Type**: `boolean` | `string` | `string[]`
- **Default:** `false`

  Whether to optimize `v-t` directive. If set to `true`, this plugin's transform will automatically translate to vue-i18n's translation function. If you need SSR, you must activate this option.

  If you want to put it manually, you can specify the signature of the translation function as a string or a string array.

  > [!WARNING]
  > About for manually signature, see the details [vue-i18n-extensions API docs](https://github.com/intlify/vue-i18n-extensions/blob/next/docs/%40intlify/vue-i18n-extensions-api.md#translationsignatures) and [usecase from vue-i18n-extensions PR](https://github.com/intlify/vue-i18n-extensions/pull/217/files#diff-3fb9543f91e011d4b0dc9beff44082fe1a99c9eab70c1afab23c3c34352b7c38R121-R200)

### `hmr`

- **Type:** `boolean`
- **Default:** `false`

  Whether to update the locale messages on the page without a reload when a locale file in `include` changes on the Vite dev server, so the state of your app is kept. Other locale files and `<i18n>` blocks that import the file are updated, too. Only the components with such a block lose their state. On the dev server, the `messages` bundle then imports each locale file instead of inlining it.

  This needs vue-i18n 11.6.0 or later. The page is still reloaded with an older version, and if:
  - the messages are not used as is, but merged or copied, such as `{ ...messages.en, extra: '...' }`, or a locale that `mergeLocaleMessage()` or an `<i18n>` block merges messages into
  - a locale file imports the file that calls `createI18n()`, also if it does so through other files
  - a `js` or `ts` locale file exports a function (see `allowDynamic`), or has other exports than the default one
  - a locale file is added or deleted

  Some text stays old until you reload the page:
  - text that is kept in a variable, such as `const title = t('title')` in `setup()`. It is not updated when the locale changes either
  - what your app makes itself from messages that vue-i18n also uses as is, such as a list of their keys or a copy

  Do not enable this if your app or a library accepts the updates of locale files itself, such as with `import.meta.hot.accept('./locales/en.json', ...)`, as Vite does not call it then.

  > [!NOTE]
  > This works on Vite only. With `experimental.bundledDev` of Vite, the page is also reloaded if another locale file or an `<i18n>` block imports the file. If they get its messages with `import()`, `import.meta.glob` or through another module, their text stays old until you reload the page.

### `transformI18nBlock`

- **Type**: `function`
- **Default:** `undefined`

  This hook allows a user to modify the `<i18n>` block before the plugin generates the translations. The hook is passed the source of the `<ii8n>` block as a `string` after the SFC is read from disk.

  **Plugin**

  ```javascript
  function transformI18nBlock(source) {
    // transformation logic
  }

  // Plugin
  vueI18n({
    transformI18nBlock
  })
  ```

  **Before**

  <!-- prettier-ignore -->
  ```html
  <i18n>
  [
    'slug-one',
    'slug-two'
  ]
  </i18n>
  ```

  **After**

  <!-- prettier-ignore -->
  ```html
  <i18n>
  {
    'en': {
      'slug-one': 'foo',
      'slug-two': 'bar'
    },
    ja: {
      'slug-one': 'foo',
      'slug-two': 'bar'
    }
  }
  </i18n>
  ```

  > [!IMPORTANT]
  > The function **must** return a string or the build will fail.

## 📜 Changelog

Details changes for each release are documented in the [CHANGELOG.md](https://github.com/intlify/bundle-tools/blob/v11/CHANGELOG.md). The version went from 6.x to 11.x to follow the major version of vue-i18n.

## ©️ License

[MIT](http://opensource.org/licenses/MIT)

<!-- eslint-enable markdown/no-missing-label-refs -->
