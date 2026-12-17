import { expect, test } from '@playwright/test'
import { openTill, payCash, prints, scan, WATER, resetTestData } from './helpers'

// Every test starts with the test counter free (no open shift).
test.beforeEach(() => resetTestData())

test('close shift: blind count by notes, then expected cash and difference', async ({ page }) => {
  await openTill(page, '1000')
  await scan(page, WATER)
  await scan(page, WATER)
  await payCash(page, '100') // + Rs 100 cash
  await expect(page.getByText('Online', { exact: true })).toBeVisible({ timeout: 10_000 })
  await page.keyboard.press('Enter')

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByText('Cash in / out').click()
  await page.getByRole('button', { name: 'Cash out' }).click()
  await page.locator('#cm-a').fill('40')
  await page.locator('#cm-r').fill('Milk for chai')
  await page.getByRole('button', { name: 'Record' }).click()
  await expect(page.getByText(/Recorded: cash out/)).toBeVisible()
  await page.getByRole('button', { name: 'Done' }).click()

  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByText('Close shift').click()
  // The expected amount is not shown before counting.
  await expect(page.getByText(/expected/i).first()).toContainText('after you submit the count')
  await page.getByLabel('Number of 1000 rupee notes or coins').fill('1')
  await page.getByLabel('Number of 50 rupee notes or coins').fill('1')
  await page.getByLabel('Number of 5 rupee notes or coins').fill('1')
  await page.getByRole('button', { name: 'Close shift with Rs 1,055.00' }).click()

  // 1000 + 100 - 40 = 1060 expected; counted 1055 → short by 5.
  await expect(page.getByText('Rs 1,060.00')).toBeVisible()
  await expect(page.getByText('Drawer is short')).toBeVisible()
  await expect(page.getByText('Rs 5.00', { exact: true })).toBeVisible()
  const before = await prints(page)
  await page.getByRole('button', { name: 'Print shift report' }).click()
  await expect.poll(() => prints(page)).toBe(before + 1)
  await page.getByRole('button', { name: 'Finish' }).click()
  await expect(page.getByText('Open your shift')).toBeVisible()
})
