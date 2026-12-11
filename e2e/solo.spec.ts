import { expect, test, type Page } from '@playwright/test'
import { loadQuestions, type Question } from '../server/questions'
import type { Mode } from '../shared/protocol'

const boards = new Map(loadQuestions().map((q) => [q.prompt, q]))
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true })
const stage = (page: Page) => page.getByTestId('match-stage')

async function startSolo(page: Page, mode: Mode) {
  await page.goto('/')
  await expect(button(page, 'Play against computer')).toBeVisible()
  await button(page, 'Play against computer').click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Nickname').fill('Avery')
  await form.getByLabel('Game mode').selectOption(mode)
  await form.getByRole('button', { name: 'Start solo game' }).click()
  await expect(stage(page)).toBeVisible()
  await expect(page.getByTestId('room-code')).toHaveCount(0)
  await expect(page.getByRole('log', { name: 'Chat messages' })).toHaveCount(0)
}

async function question(page: Page): Promise<Question> {
  const text = (await page.getByTestId('survey-prompt').textContent())?.trim()
  const data = text && boards.get(text)
  if (!data) throw new Error('Missing survey board: ' + text)
  return data
}

async function guess(page: Page, text: string) {
  const field = page.getByRole('textbox', { name: 'Your answer' })
  await field.fill(text)
  await field.press('Enter')
}

test('one guest races the computer through three private boards and a rematch', async ({
  page,
}) => {
  test.setTimeout(120_000)
  await startSolo(page, 'head-to-head')
  for (let round = 1; round <= 3; round++) {
    await expect(stage(page)).toHaveAttribute('data-round', String(round))
    if (round === 1) {
      const prompt = await page.getByTestId('survey-prompt').textContent()
      await page.reload()
      await expect(page.getByTestId('survey-prompt')).toHaveText(prompt!)
    }
    const q = await question(page)
    for (const [i, a] of q.answers.entries()) {
      await guess(page, a.label)
      await expect(page.locator('.answer-board li strong')).toHaveCount(i + 1)
    }
    // Both seats must finish independently, well before the 60-second timeout.
    await expect(stage(page)).toHaveAttribute('data-phase', 'reveal', {
      timeout: 40_000,
    })
    await button(page, 'Next').click()
  }
  await expect(stage(page)).toHaveAttribute('data-phase', 'finished')
  await expect(stage(page).locator('.standings')).toContainText('Computer')
  await button(page, 'Play again').click()
  await expect(stage(page)).toHaveAttribute('data-round', '1')
  await expect(stage(page)).toHaveAttribute('data-phase', 'guess')
})

test('a single player can face a buzzing computer family and reach the bonus and results', async ({
  page,
}) => {
  test.setTimeout(150_000)
  await startSolo(page, 'families')
  // Give the computer the first buzz and observe it on the shared board.
  await expect(stage(page).getByRole('status')).toContainText('buzzed first', {
    timeout: 10_000,
  })
  let sawBonus = false
  const end = Date.now() + 125_000
  while (Date.now() < end) {
    const phase = await stage(page).getAttribute('data-phase')
    if (phase === 'finished') break
    if (phase === 'bonus' || phase === 'bonus-reveal') sawBonus = true
    if (await button(page, 'Next').isVisible()) {
      await button(page, 'Next').click()
    } else if (await button(page, 'Buzz in').isVisible()) {
      await button(page, 'Buzz in').click()
    } else if (await button(page, 'Play').isVisible()) {
      await button(page, 'Play').click()
    } else if (
      await page.getByRole('textbox', { name: 'Your answer' }).isVisible()
    ) {
      if (phase === 'bonus') {
        await button(page, 'Skip').click()
      } else {
        const q = await question(page)
        const visible = await page
          .locator('.answer-board li strong')
          .allTextContents()
        const answer = q.answers.find((a) => !visible.includes(a.label))
        if (answer) await guess(page, answer.label)
      }
    }
    // The opponent thinks on the same real server timer as it does for a guest.
    await new Promise((resolve) => setTimeout(resolve, 140))
  }
  expect(sawBonus).toBe(true)
  await expect(stage(page)).toHaveAttribute('data-phase', 'finished')
  await button(page, 'Play again').click()
  await expect(stage(page)).toHaveAttribute('data-round', '1')
  await expect(stage(page)).toHaveAttribute('data-phase', 'faceoff')
})
