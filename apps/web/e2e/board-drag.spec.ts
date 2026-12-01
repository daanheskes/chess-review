import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/#/openings/italian-game/italian-game-1s61svr?side=w')
  await page.getByRole('combobox', { name: 'Training level' }).selectOption('1')
})

for (const endEvent of ['pointerup', 'pointercancel'] as const) {
  test(`a quick ${endEvent} does not leave a ghost or prevent clicking a move`, async ({ page }) => {
    const pawn = page.locator('[data-square="e2"] [data-piece="wP"]')
    await pawn.evaluate((element, end) => {
      const rect = element.getBoundingClientRect()
      const x = rect.x + rect.width / 2
      const y = rect.y + rect.height / 2
      const pointer = { bubbles: true, isPrimary: true, pointerId: 1, pointerType: 'mouse' }
      element.dispatchEvent(
        new PointerEvent('pointerdown', { ...pointer, button: 0, buttons: 1, clientX: x, clientY: y }),
      )
      document.dispatchEvent(
        new PointerEvent('pointermove', { ...pointer, buttons: 1, clientX: x + 3, clientY: y }),
      )
      document.dispatchEvent(new PointerEvent(end, { ...pointer, clientX: x + 3, clientY: y }))
    }, endEvent)

    // dnd-kit suppresses the click following a drag for 50 ms.
    await page.waitForTimeout(100)
    await expect(pawn).toHaveCSS('opacity', '1')
    await pawn.click()
    await expect(page.locator('[data-square="e4"] .dot-target')).toBeVisible()
    await page.locator('[data-square="e4"]').click()
    await expect(page.locator('[data-square="e4"] [data-piece="wP"]')).toBeVisible()
  })
}

test('a normal drag still makes a move', async ({ page }) => {
  await page.locator('[data-square="e2"]').scrollIntoViewIfNeeded()
  const from = await page.locator('[data-square="e2"]').boundingBox()
  const to = await page.locator('[data-square="e4"]').boundingBox()
  if (!from || !to) throw new Error('Board squares were not measurable')
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect(page.locator('[data-square="e4"] [data-piece="wP"]')).toBeVisible()
})

test('all openings are reachable and searchable', async ({ page }) => {
  await page.goto('/#/openings')
  const browseAll = page.getByRole('link', { name: 'Browse all openings' })
  await expect(browseAll).toHaveCSS('text-decoration-line', 'none')
  await expect(page.getByRole('button', { name: 'Practice without opening' })).toHaveClass(/cta/)
  await browseAll.click()
  await expect(page).toHaveURL(/#\/openings\/all-openings$/)
  await expect(page.getByRole('heading', { name: 'All openings' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Card view' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.learn-all-opening-cards')).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Filter by side' })).toBeVisible()
  const level = page.getByRole('combobox', { name: 'Level' })
  const style = page.getByRole('combobox', { name: 'Style' })
  await expect(level).toBeVisible()
  await expect(style).toBeVisible()

  await page.getByRole('radio', { name: 'Black' }).check()
  await expect(page.getByText('Alekhine Defense', { exact: true })).toBeVisible()
  await expect(page.getByText('Italian Game', { exact: true })).toHaveCount(0)
  await page.getByRole('radio', { name: 'All' }).check()
  await expect(level.locator('option[value="Unrated"]')).toHaveCount(0)
  await expect(style.locator('option[value="Unclassified"]')).toHaveCount(0)
  await expect(page.locator('.learn-card-tags').filter({ hasText: /Unrated|Unclassified/ })).toHaveCount(0)
  await expect(page.getByText('Amar Opening', { exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'List view' }).click()
  await expect(page.getByRole('list', { name: 'All openings' })).toBeVisible()
  await expect(page.getByRole('link', { name: /Italian Game/ })).toContainText('Beginner')

  const search = page.getByRole('searchbox', { name: 'Search all openings' })
  await search.fill('Amar Opening')
  await expect(page.getByRole('status')).toContainText(/Showing \d+ of \d+ openings/)
  await expect(page.getByRole('link', { name: /Amar Opening/ })).toBeVisible()
  await expect(page.getByRole('link', { name: /Italian Game/ })).toHaveCount(0)

  await page.getByRole('button', { name: 'Card view' }).click()
  await expect(page.getByText('Amar Opening', { exact: true })).toBeVisible()
  await search.fill('Clemenz Opening')
  await expect(page.getByRole('img', { name: 'First white piece in an example: pawn (h3)' })).toBeVisible()
})
