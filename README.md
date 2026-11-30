# @intlify/bundle-tools

[![Lint](https://github.com/intlify/bundle-tools/actions/workflows/lint.yml/badge.svg)](https://github.com/intlify/bundle-tools/actions/workflows/lint.yml)
[![Test](https://github.com/intlify/bundle-tools/actions/workflows/test.yml/badge.svg)](https://github.com/intlify/bundle-tools/actions/workflows/test.yml)

The bundle tools for Vue I18n

## 📦 Packages

| Package                                                                                          | Bundler        | Version (click for changelogs)                                                                                                                                                                    | Status                   |
| ------------------------------------------------------------------------------------------------ | :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :----------------------- |
| [@intlify/unplugin-vue-i18n](packages/unplugin-vue-i18n)                                         | vite / webpack | [![unplugin-vue-i18n version](https://img.shields.io/npm/v/@intlify/unplugin-vue-i18n.svg?label=%20&&color=yellow)](CHANGELOG.md)                                                                 | Stable                   |
| [@intlify/vite-plugin-vue-i18n](https://www.npmjs.com/package/@intlify/vite-plugin-vue-i18n)     | vite           | [![vite-plugin-vue-i18n version](https://img.shields.io/npm/v/@intlify/vite-plugin-vue-i18n.svg?label=%20&&color=blueviolet)](.unmaintained/vite-plugin-vue-i18n/CHANGELOG.md) (**until Vite 3**) | Hot fix maintenance only |
| [@intlify/vue-i18n-loader](https://www.npmjs.com/package/@intlify/vue-i18n-loader)               | webpack        | [![vue-i18n-loader version](https://img.shields.io/npm/v/@intlify/vue-i18n-loader.svg?label=%20&color=blue)](.unmaintained/vue-i18n-loader/CHANGELOG.md) (**for vue-i18n@9.x**)                   | Hot fix maintenance only |
| [@intlify/rollup-plugin-vue-i18n](https://www.npmjs.com/package/@intlify/rollup-plugin-vue-i18n) | rollup         | [![rollup-plugin-vue-i18n version](https://img.shields.io/npm/v/@intlify/rollup-plugin-vue-i18n.svg?label=%20&color=red)](.unmaintained/rollup-plugin-vue-i18n/CHANGELOG.md)                      | Hot fix maintenance only |

## 🔢 Versioning

Since v11 the packages share one version number, which follows the major version of [vue-i18n](https://github.com/intlify/vue-i18n). `@intlify/unplugin-vue-i18n` went from 6.x to 11.x and `@intlify/bundle-utils` from 10.x to 11.x, there are no stable versions in between.

Changes are documented in the changelog of [11.x](https://github.com/intlify/bundle-tools/blob/v11/CHANGELOG.md) and [12.x](https://github.com/intlify/bundle-tools/blob/main/CHANGELOG.md).

## 💪 Contribution

See [Contributing Guide](https://github.com/intlify/bundle-tools/tree/main/.github/contributing.md).

## ©️ License

[MIT](http://opensource.org/licenses/MIT)
