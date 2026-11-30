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

Since v11, `@intlify/unplugin-vue-i18n` and `@intlify/bundle-utils` share one version number and are released together. The major version follows the major version of [vue-i18n](https://github.com/intlify/vue-i18n) the packages are made for, which is why the version numbers jump:

| Version      | Made for     | Continues from                                                                   | Branch                                                      | npm dist-tag |
| ------------ | ------------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------- | ------------ |
| 11.x         | vue-i18n v11 | `@intlify/unplugin-vue-i18n@6.0.8`, `@intlify/bundle-utils@10.0.1`               | [`v11`](https://github.com/intlify/bundle-tools/tree/v11)   | `latest`     |
| 12.x (alpha) | vue-i18n v12 | `@intlify/unplugin-vue-i18n@7.0.0-beta.2`, `@intlify/bundle-utils@11.0.0-beta.0` | [`main`](https://github.com/intlify/bundle-tools/tree/main) | `next`       |

- There are no stable 7.x to 10.x versions of `@intlify/unplugin-vue-i18n`. Its `7.0.0-beta.x` versions are prereleases of what is now 12.x.
- `@intlify/bundle-utils@11.0.0-beta.0` is a prerelease of what is now 12.x as well, not of 11.0.0. `11.0.0-beta.3` and later are prereleases of 11.0.0.
- v11.0.0-beta.1, v11.0.0-beta.2, v11.0.2, v11.0.4, v11.0.5 and v11.0.6 were tagged but not published to npm.
- The git tag `v7.0.0-beta.1` is an unpublished first attempt at v11, it is unrelated to `@intlify/unplugin-vue-i18n@7.0.0-beta.1` on npm.

Changes are documented in the changelog of each branch: [11.x](https://github.com/intlify/bundle-tools/blob/v11/CHANGELOG.md), [12.x](https://github.com/intlify/bundle-tools/blob/main/CHANGELOG.md). Versions before v11 have a changelog in each package directory.

## 💪 Contribution

See [Contributing Guide](https://github.com/intlify/bundle-tools/tree/main/.github/contributing.md).

## ©️ License

[MIT](http://opensource.org/licenses/MIT)
