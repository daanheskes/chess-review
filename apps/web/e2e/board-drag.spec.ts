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
