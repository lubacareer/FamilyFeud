import { expect, test, type Page } from '@playwright/test'

async function duplicateTab(page: Page) {
  const popup = page.waitForEvent('popup')
  await page.evaluate(() => { window.open('/', '_blank') })
  return popup
}

test('a duplicate tab can start separately or recover the original room after it closes', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Create a room' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Nickname').fill('Avery')
  await dialog.getByLabel('Room name').fill('Avery’s table')
  await dialog.getByRole('button', { name: 'Create room' }).click()
  const code = page.getByTestId('room-code')
  await expect(code).toBeVisible()
  const originalCode = await code.innerText()

  const independent = await duplicateTab(page)
  await independent.getByRole('button', { name: 'Start as a new player' }).click()
  await independent.getByRole('button', { name: 'Join with a code' }).click()
  const join = independent.getByRole('dialog')
  await join.getByLabel('Nickname').fill('Robin')
  await join.getByLabel('Room code').fill(originalCode)
  await join.getByRole('button', { name: 'Join room' }).click()
  await expect(independent.getByTestId('room-code')).toHaveText(originalCode)
  await expect(code).toHaveText(originalCode)
  await expect(page.getByRole('button', { name: 'Start game' })).toBeEnabled()

  const returning = await duplicateTab(page)
  await expect(returning.getByRole('button', { name: 'Start as a new player' })).toBeVisible()
  await page.close()
  await expect(returning.getByTestId('room-code')).toHaveText(originalCode)
  await expect(returning.getByRole('button', { name: 'Start game' })).toBeEnabled()
  await expect(independent.getByRole('button', { name: 'Start game' })).toHaveCount(0)
})
