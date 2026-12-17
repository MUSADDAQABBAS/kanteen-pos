import { expect, test } from '@playwright/test'
import { CHIPS, openTill, payCash, prints, scan, WATER, resetTestData } from './helpers'

// Every test starts with the test counter free (no open shift).
test.beforeEach(() => resetTestData())

test('scan to receipt: a cash sale with only scanner and keyboard', async ({ page }) => {
  await openTill(page)
  const t0 = Date.now()
  await scan(page, WATER)
  await expect(page.getByText('E2E Water')).toBeVisible()
  const firstItemMs = Date.now() - t0
  await scan(page, WATER) // scanning again increases the quantity
  await scan(page, CHIPS)
  await expect(page.getByTestId('cart-total')).toHaveText('Rs 130.00')
  await expect(page.getByText('2 × 50.00')).toBeVisible()

  await scan(page, '123456789') // unknown barcode: clear message, cart unchanged
  await expect(page.getByText('Unknown barcode 123456789')).toBeVisible()
  await expect(page.getByTestId('cart-total')).toHaveText('Rs 130.00')

  await payCash(page, '500')
  await expect(page.getByTestId('done-change')).toHaveText('Rs 370.00')
  await expect(page.getByText(/E1-\d{6}/)).toBeVisible()
  expect(await prints(page)).toBe(1)
  // The scan appeared well within the 100 ms budget plus browser automation overhead.
  expect(firstItemMs).toBeLessThan(1500)

  // The sale reaches the server.
  await expect(page.getByText('Online', { exact: true })).toBeVisible({ timeout: 10_000 })
  const receipt = (await page.getByText(/E1-\d{6}/).first().textContent())!.trim().slice(0, 9)
  const res = await page.request.get(`/api/sales/receipt/${receipt}/`)
  expect(res.ok()).toBeTruthy()
  const sale = await res.json()
  expect(sale.total).toBe('130.00')
  expect(sale.change_given).toBe('370.00')
  expect(sale.cost_total).toBeUndefined() // cashier never receives cost
})

test('a scanned item appears in the cart in under 100 ms', async ({ page }) => {
  await openTill(page)
  // Dispatch scanner keystrokes inside the page and time Enter → cart line painted.
  const timings = await page.evaluate(async (codes: string[]) => {
    const out: number[] = []
    for (const code of codes) {
      const before = document.querySelectorAll('[aria-label="Items in cart"] li[data-selected]').length
      for (const ch of code) window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true }))
      const t0 = performance.now()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await new Promise<void>((resolve) => {
        const check = () => {
          const total = document.querySelector('[data-testid="cart-total"]')?.textContent
          if (document.querySelectorAll('[aria-label="Items in cart"] li[data-selected]').length !== before || total !== window.__lastTotal) {
            window.__lastTotal = total ?? ''
            requestAnimationFrame(() => resolve())
          } else requestAnimationFrame(check)
        }
        check()
      })
      out.push(performance.now() - t0)
      await new Promise((r) => setTimeout(r, 200))
    }
    return out
  }, [WATER, CHIPS, WATER, CHIPS, WATER])
  console.log('scan-to-cart ms:', timings.map((t) => t.toFixed(1)).join(', '))
  expect(Math.max(...timings)).toBeLessThan(100)
  await expect(page.getByTestId('cart-total')).toHaveText('Rs 210.00')
})

declare global {
  interface Window { __lastTotal: string }
}
