import { expect, type Page } from '@playwright/test'
export { resetTestData } from './global-setup'

export const CASHIER = { username: 'e2e_cashier', password: 'Cashier-e2e-2026' }
export const MANAGER = { username: 'e2e_manager', password: 'Manager-e2e-2026', pin: '2468' }
export const WATER = '900000000001' // Rs 50
export const CHIPS = '900000000002' // Rs 30

export async function signIn(page: Page, user: { username: string; password: string }): Promise<void> {
  await page.goto('/login')
  await page.fill('#username', user.username)
  await page.fill('#password', user.password)
  await page.click('button[type=submit]')
  await page.waitForURL((u) => !u.pathname.startsWith('/login'))
}

/** Stub the print dialog and count how many times it was opened. */
export async function stubPrint(page: Page): Promise<void> {
  await page.addInitScript(() => {
    ;(window as unknown as { __prints: number }).__prints = 0
    window.print = () => { (window as unknown as { __prints: number }).__prints++ }
  })
}

export async function prints(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __prints: number }).__prints)
}

/** Type like a USB scanner: fast keys ending in Enter, with no box focused. */
export async function scan(page: Page, code: string): Promise<void> {
  await page.keyboard.type(code, { delay: 4 })
  await page.keyboard.press('Enter')
}

/** Sign in as the cashier, bind this browser to counter E1 and open a shift. */
export async function openTill(page: Page, float = '1000'): Promise<void> {
  await stubPrint(page)
  await signIn(page, CASHIER)
  await page.waitForURL('**/pos')
  await page.getByRole('button', { name: /Test counter/ }).click()
  await page.fill('#oc', float)
  await page.getByRole('button', { name: 'Open shift' }).click()
  await expect(page.getByTestId('cart-total')).toHaveText('Rs 0.00')
  await page.locator('body').click({ position: { x: 600, y: 500 } })
}

export async function payCash(page: Page, tendered: string): Promise<void> {
  await page.keyboard.press('F2')
  await expect(page.getByTestId('to-pay')).toBeVisible()
  await page.keyboard.type(tendered)
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('done-change')).toBeVisible()
}
