export { checkInstallPackage, getVueI18nVersion } from './deps'
export { generate as generateJavaScript } from './js'
export { generate as generateJSON } from './json'
export { generate as generateTypescript } from './ts'
export { generate as generateYAML, parse as parseYAML } from './yaml'

export type { CodeGenOptions, CodeGenResult, DevEnv } from './codegen'
export type { InstalledPackage } from './deps'
