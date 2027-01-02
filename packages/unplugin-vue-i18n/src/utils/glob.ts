import { isAbsolute, posix, relative, resolve } from 'node:path'
import { escapePath, glob, isDynamicPattern } from 'tinyglobby'

/** A pattern that starts with `!` leaves out files, but `!(a|b)` is a group */
export const RE_EXCLUSION = /^!(?!\()/

const withSlash = (path: string) => (path.endsWith('/') ? path : `${path}/`)

/** The folder where a pattern starts, such as `/src/locales` of `/src/locales/**` */
export function getBaseDir(pattern: string): string {
  const parts = pattern.split('/')
  // `{` can be far from its `}`, such as in `../{app/src,ui/src}/*.js`
  const index = parts.findIndex(part => part.includes('{') || isDynamicPattern(part))
  return parts.slice(0, index).join('/')
}

/** Whether a pattern starts outside the current folder, such as `../*\/locales/*.json` */
export function startsOutside(pattern: string): boolean {
  // not for a name such as `..locales`
  return /^\.\.(?:[\\/]|$)/.test(relative(process.cwd(), pattern))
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
  // `normalize()` of `pathe` would make the drive letter of Windows upper case, but the ids of the bundlers have it as it is in
  // the current folder
  const current = folder.replaceAll('\\', '/')
  let cwd = current
  // Only a pattern with a wildcard can come back into the current folder
  for (const item of [pattern, ...ignore].filter(item => isDynamicPattern(item))) {
    // For `/**`, `getBaseDir()` returns an empty string, so add the slash of the root
    const base = getBaseDir(item) + (isAbsolute(item) ? '/' : '')
    const dir = resolve(current, base).replaceAll('\\', '/')
    if (withSlash(cwd).startsWith(withSlash(dir))) cwd = dir
  }
  const fromCwd = (item: string) => {
    if (cwd === current) return item
    const path = isAbsolute(item) ? item : `${escapePath(current)}/${item}`
    // Here, `!` is the start of a name
    return posix.relative(escapePath(cwd), path).replace(RE_EXCLUSION, '\\!')
  }
  return glob(fromCwd(pattern), {
    cwd,
    ignore: ignore.map(fromCwd),
    expandDirectories: false,
    absolute: true
  })
}
