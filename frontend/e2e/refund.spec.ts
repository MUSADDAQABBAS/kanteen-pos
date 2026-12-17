import { expect, test } from '@playwright/test'
import { MANAGER, openTill, payCash, prints, scan, WATER, resetTestData } from './helpers'

// Every test starts with the test counter free (no open shift).
test.beforeEach(() => resetTestData())

test('refund: cashier refunds one item with the manager PIN and a refund slip prints', async ({ page }) => {
  await openTill(page)
  await scan(page, WATER)
  await scan(page, WATER)
  await scan(page, WATER)
  await payCash(page, '150')
  const receipt = (await page.getByText(/E1-\d{6}/).first().textContent())!.trim().slice(0, 9)
  await expect(page.getByText('Online', { exact: true })).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('Enter')

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByText('Sales, reprint and refunds').click()
  await page.getByPlaceholder(/Receipt number/).fill(receipt)
  await page.getByRole('button', { name: 'Find' }).click()
  await page.getByRole('button', { name: 'Refund' }).click()
  await page.getByLabel('Refund quantity of E2E Water').fill('1')
  await page.locator('#rf-r').fill('Bottle leaking')
  // Without approval the button stays disabled; with a wrong PIN the server refuses.
  await expect(page.getByRole('button', { name: 'Refund', exact: true }).last()).toBeDisabled()
  await page.locator('#ap-user').selectOption(MANAGER.username)
  await page.locator('#ap-pin').fill('0000')
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await expect(page.getByText(/PIN is not correct/)).toBeVisible()
  await page.locator('#ap-pin').fill(MANAGER.pin)
  const before = await prints(page)
  await page.getByRole('button', { name: 'Refund', exact: true }).last().click()
  await expect(page.getByText(/Refunded .*Bottle leaking/)).toBeVisible()
  expect(await prints(page)).toBe(before + 1)

  const sale = await (await page.request.get(`/api/sales/receipt/${receipt}/`)).json()
  expect(sale.refunds).toHaveLength(1)
  expect(sale.refunds[0].total).toBe('50.00')
  expect(sale.items[0].refunded_quantity).toBe('1.000')
})
