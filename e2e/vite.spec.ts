import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { getText } from './helper'
import { startServer } from './setup-server'

import type { Browser, Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { ServerContext } from './setup-server'

// TODO: extract to shim.d.ts
// eslint-disable-next-line @typescript-eslint/no-namespace -- ignore
declare namespace global {
  let browser: Browser
  let page: Page
}

let ctx: ServerContext
describe('vite', () => {
  beforeAll(async () => {
    ctx = await startServer()
    await global.page.goto(ctx.url('/'))
  })

  afterAll(async () => {
    ctx.serverProcess.kill()
  })

  test('initial rendering', async () => {
    expect(await getText(global.page, '#lang label')).toMatch('言語')
    expect(await getText(global.page, '#fruits label')).toMatch('バナナが欲しい？')
    expect(await getText(global.page, '#msg')).toMatch('こんにちは、世界！')
  })

  test('change locale', async () => {
    await global.page.selectOption('#lang select', 'en')
    expect(await getText(global.page, '#lang label')).toMatch('Language')
    expect(await getText(global.page, '#msg')).toMatch('hello, world!')
  })

  test('change banana select', async () => {
    await global.page.selectOption('#fruits select', '3')
    expect(await getText(global.page, '#banana')).toMatch('バナナ 3 個')
  })

  // Vite skips its import analysis for `.json` modules, so they take another path than the other files
  test.for([
    ['fruits/ja.json5', '#banana', 'バナナ 3 個', 'バナナ 3 本', '{n} 個', '{n} 本'],
    [
      'ja.json',
      '#fruits label',
      'バナナが欲しい？',
      'バナナが欲しいですか？',
      'しい？',
      'しいですか？'
    ]
  ])('update %s without a page reload', async ([file, selector, before, after, from, to]) => {
    const path = fileURLToPath(new URL(`../examples/vite/src/locales/${file}`, import.meta.url))
    const source = await readFile(path, 'utf8')
    const text = () => getText(global.page, selector)
    await global.page.selectOption('#fruits select', '3')
    // it is gone if the page is reloaded
    await global.page.evaluate(() => Object.assign(window, { __e2eMarker: true }))
    try {
      await writeFile(path, source.replace(from, to))
      await expect.poll(text, { timeout: 5000 }).toBe(after)
    } finally {
      // Vite ignores a second change of the same file within 50 ms
      await sleep(100)
      await writeFile(path, source)
    }
    await expect.poll(text, { timeout: 5000 }).toBe(before)

    expect(await global.page.evaluate(() => '__e2eMarker' in window)).toBe(true)
    expect(await global.page.inputValue('#fruits select')).toBe('3')
  })
})
