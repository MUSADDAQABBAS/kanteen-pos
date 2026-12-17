// Visual check helper: signs in and screenshots routes at several viewport sizes.
// Usage: node scripts/shots.mjs <outDir> <username> <password> <route>[@WxH][:dark] ...
// Example: node scripts/shots.mjs ./shots owner secret /settings@1366x768 /settings:dark
import { chromium } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'

const [outDir, username, password, ...routes] = process.argv.slice(2)
const base = process.env.BASE_URL ?? 'http://localhost:5173'
mkdirSync(outDir, { recursive: true })

const browser = await chromium.launch()
const errors = []
for (const spec of routes) {
  const dark = spec.endsWith(':dark')
  const [route, size = '1366x768'] = spec.replace(/:dark$/, '').split('@')
  const [width, height] = size.split('x').map(Number)
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: dark ? 'dark' : 'light' })
  const page = await ctx.newPage()
  page.on('console', (m) => m.type() === 'error' && errors.push(`${route}: ${m.text()}`))
  page.on('pageerror', (e) => errors.push(`${route}: ${e.message}`))
  if (username !== '-') {
    await page.goto(`${base}/login`)
    await page.fill('#username', username)
    await page.fill('#password', password)
    await page.click('button[type=submit]')
    await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 10000 })
  }
  await page.goto(`${base}${route}`)
  await page.waitForLoadState('networkidle')
  await page.waitForTimeout(400)
  const name = `${route.replace(/[^a-z0-9]+/gi, '_')}_${width}x${height}${dark ? '_dark' : ''}.png`
  await page.screenshot({ path: join(outDir, name), fullPage: false })
  console.log('saved', name)
  await ctx.close()
}
await browser.close()
if (errors.length) {
  console.log('CONSOLE ERRORS:\n' + errors.join('\n'))
  process.exitCode = 1
}
