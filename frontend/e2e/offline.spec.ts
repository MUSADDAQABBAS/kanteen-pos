import { expect, test } from '@playwright/test'
import { openTill, payCash, scan, WATER, resetTestData } from './helpers'

// Every test starts with the test counter free (no open shift).
test.beforeEach(() => resetTestData())

test('going offline: cash sales continue, are stored, and sync once when back online', async ({ page, context }) => {
  await openTill(page)
  await context.setOffline(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await expect(page.getByText(/Offline/)).toBeVisible()

  await scan(page, WATER)
  await scan(page, WATER)
  await payCash(page, '')
  await expect(page.getByText(/saved offline/)).toBeVisible()
  await expect(page.getByText(/1 to sync/)).toBeVisible()
  const receipt = (await page.getByText(/E1-\d{6}/).first().textContent())!.trim().slice(0, 9)

  // Credit needs the connection and says so.
  await page.keyboard.press('Enter')
  await page.keyboard.press('F8')
  await expect(page.getByText('Customer accounts need the connection.')).toBeVisible()
  await page.keyboard.press('Escape')

  // A second offline sale, then reload the app while offline: it still starts (service worker).
  await scan(page, WATER)
  await payCash(page, '100')
  await expect(page.getByText(/2 to sync/)).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('cart-total')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText(/2 to sync/)).toBeVisible()

  await context.setOffline(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect(page.getByText('Online', { exact: true })).toBeVisible({ timeout: 20_000 })

  const res = await page.request.get(`/api/sales/receipt/${receipt}/`)
  expect(res.ok()).toBeTruthy()
  const sale = await res.json()
  expect(sale.is_offline).toBe(true)
  expect(sale.total).toBe('100.00')
  // Re-sending the stored sale does not create a second one.
  const again = await page.request.get('/api/sales/', { params: { search: receipt } })
  expect((await again.json()).count).toBe(1)
})
