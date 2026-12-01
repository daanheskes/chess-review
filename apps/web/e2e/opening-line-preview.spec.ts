import { expect, test } from '@playwright/test'

test('shows each opening line at its final position and keeps Watch starting at move zero', async ({
  page,
}) => {
  await page.goto('/#/openings/italian-game')

  const preview = page.locator('.learn-line-preview').first()
  await expect(preview).toHaveAttribute('aria-label', 'Italian Game preview, move 5 of 5')

  await page.getByRole('button', { name: 'Watch', exact: true }).first().click()
  await expect(preview).toHaveAttribute('aria-label', 'Italian Game preview, move 0 of 5')
})
