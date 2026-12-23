import { expect, test } from '@playwright/test'

test('main navigation updates routes without loading a new document', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    ;(window as Window & { __spaSentinel?: string }).__spaSentinel = 'preserved'
  })

  await page.getByRole('link', { name: 'Openings' }).click()

  await expect(page).toHaveURL(/\/openings$/)
  await expect
    .poll(() => page.evaluate(() => (window as Window & { __spaSentinel?: string }).__spaSentinel))
    .toBe('preserved')
})

test('train route loads through normal SPA navigation', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Train' }).click()
  await expect(page).toHaveURL(/\/train$/)
  await expect(page.getByRole('heading', { name: /train/i })).toBeVisible()
})
