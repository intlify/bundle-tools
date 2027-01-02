import { isAbsolute, resolve } from 'node:path'
import { escapePath, glob, isDynamicPattern } from 'tinyglobby'

const withSlash = (path: string) => (path.endsWith('/') ? path : `${path}/`)

/** The folder where a pattern starts, such as `/src/locales` of `/src/locales/**` */
export function getBaseDir(pattern: string): string {
  const parts = pattern.split('/')
  const index = parts.findIndex(part => isDynamicPattern(part))
  return parts.slice(0, index).join('/')
}

/**
 * Finds the files that a pattern matches. `tinyglobby` compares their paths from `cwd`, and there `../*\/locales/*.json`
 * does not match `locales/en.json` (#858). So if a pattern starts above the current folder, search from where it starts
 */
export async function search(
  pattern: string,
  ignore: string[] = [],
  folder: string = process.cwd()
): Promise<string[]> {
  // The default of `cwd` is the folder that was the current one when `tinyglobby` was loaded. `normalize()` of `pathe` would
  // make the drive letter of Windows upper case, but the ids of the bundlers have it as it is in the current folder
  const current = folder.replaceAll('\\', '/')
  let cwd = current
  for (const item of [pattern, ...ignore]) {
    // For `/**`, `getBaseDir()` returns an empty string, so add the slash of the root
    const base = getBaseDir(item) + (isAbsolute(item) ? '/' : '')
    const dir = resolve(current, base).replaceAll('\\', '/')
    if (withSlash(cwd).startsWith(withSlash(dir))) cwd = dir
  }
  const fromCwd = (item: string) =>
    cwd === current || isAbsolute(item) ? item : `${escapePath(current)}/${item}`
  return glob(fromCwd(pattern), {
    cwd,
    ignore: ignore.map(fromCwd),
    expandDirectories: false,
    absolute: true
  })
}
