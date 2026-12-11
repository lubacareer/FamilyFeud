import { expect, test as base, type Page, type TestInfo } from '@playwright/test'
import { loadQuestions } from '../server/questions'
import type { Mode, Phase } from '../shared/protocol'

const cards = new Map(loadQuestions().map(q => [q.prompt, q]))
const miss = 'zzq no surveyed answer zzq'

const test = base.extend<{ party: { host: Page; guest: Page } }>({
  party: async ({ browser, baseURL }, use) => {
    const desktop = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } })
    const mobile = await browser.newContext({
      baseURL, viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1,
    })
    const [host, guest] = await Promise.all([desktop.newPage(), mobile.newPage()])
    const errors: string[] = []
    for (const page of [host, guest]) page.on('pageerror', error => errors.push(error.message))
    try {
      await Promise.all([host.goto('/'), guest.goto('/')])
      await use({ host, guest })
      expect(errors, 'uncaught browser errors').toEqual([])
    } finally {
      await Promise.all([desktop.close(), mobile.close()])
    }
  },
})

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const stage = (page: Page) => page.getByTestId('match-stage')
const prompt = (page: Page) => page.getByTestId('survey-prompt')

async function screenshot(page: Page, info: TestInfo, name: string) {
  await page.evaluate(() => document.fonts.ready)
  const width = await page.evaluate(() => ({
    content: document.documentElement.scrollWidth, viewport: window.innerWidth,
  }))
  expect(width.content, 'content wider than viewport').toBeLessThanOrEqual(width.viewport)
  expect(width.viewport).toBe(page.viewportSize()?.width)
  const path = info.outputPath(name + '.png')
  await page.screenshot({ path, fullPage: true, animations: 'disabled' })
  await info.attach(name, { path, contentType: 'image/png' })
}

async function joinRoom(host: Page, guest: Page, mode: Mode, byInvite = false) {
  const name = mode === 'families' ? 'Family night' : 'Friday head to head'
  const listed = mode === 'head-to-head'
  await button(host, 'Create a room').click()
  const create = host.getByRole('dialog')
  await create.getByLabel('Nickname').fill('Terry')
  await create.getByLabel('Room name').fill(name)
  await create.getByLabel('Game mode').selectOption(mode)
  await create.getByLabel('List in public lobby').setChecked(listed)
  await create.getByLabel('Enable room chat').check()
  await create.getByRole('button', { name: 'Create room' }).click()
  const code = host.getByTestId('room-code')
  await expect(code).toHaveText(listed ? /^[A-Z2-9]{6}$/ : /^[A-Z2-9]{10}$/)
  await expect(button(host, 'Start game')).toBeDisabled()
  const publicList = guest.getByRole('list', { name: 'Public rooms' })
  if (listed) await expect(publicList).toContainText(name)
  else {
    await guest.reload()
    await expect(guest.getByText('Connected',{exact:true})).toHaveCount(1)
    await expect(publicList).not.toContainText(name)
  }

  const roomCode = await code.innerText()
  if (byInvite) await guest.goto('/?room=' + roomCode)
  else await button(guest, 'Join with a code').click()
  const join = guest.getByRole('dialog')
  await join.getByLabel('Nickname').fill('Robin')
  if (byInvite) await expect(join.getByLabel('Room code')).toHaveValue(roomCode)
  else await join.getByLabel('Room code').fill(roomCode)
  await join.getByRole('button', { name: 'Join room' }).click()
  await expect(guest.getByTestId('room-code')).toHaveText(await code.innerText())
  await expect(button(host, 'Start game')).toBeEnabled()
}

async function phase(page: Page, current: Phase, round?: number) {
  await expect(stage(page)).toHaveAttribute('data-phase', current)
  if (round !== undefined) await expect(stage(page)).toHaveAttribute('data-round', String(round))
}

async function card(page: Page) {
  const text = (await prompt(page).textContent())?.trim() ?? ''
  const record = cards.get(text)
  if (!record) throw new Error('Displayed question is missing from the shipped deck: ' + text)
  return record
}

async function answer(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'Your answer' }).fill(text)
  await button(page, 'Submit answer').click()
}

async function strikeOut(page: Page) {
  for (let i = 1; i <= 3; i++) {
    await answer(page, miss)
    if (i < 3) await expect(stage(page).getByLabel(i + ' strikes')).toBeVisible()
  }
}

test('leaving an invite link returns the guest to the lobby', async ({ party: { host, guest } }) => {
  await joinRoom(host, guest, 'families', true)
  await button(guest, 'Leave room').click()
  await expect(guest.getByRole('heading', { name: 'Game Lobby' })).toBeVisible()
  await expect(guest.getByRole('dialog')).toHaveCount(0)
})

test('individual boards stay private through refresh, three rounds and a rematch', async ({ party: { host, guest } }, info) => {
  await expect(button(host, 'Create a room')).toBeVisible()
  await expect(button(guest, 'Create a room')).toBeVisible()
  await screenshot(host, info, 'lobby-desktop')
  await screenshot(guest, info, 'lobby-mobile')
  await joinRoom(host, guest, 'head-to-head')
  await guest.getByRole('textbox', { name: 'Chat message' }).fill('Ready from my phone')
  await button(guest, 'Send message').click()
  await expect(host.getByRole('log', { name: 'Chat messages' })).toContainText('Ready from my phone')
  await button(host, 'Start game').click()

  let score = 0
  for (let round = 1; round <= 3; round++) {
    await Promise.all([phase(host, 'guess', round), phase(guest, 'guess', round)])
    const q = await card(host)
    const top = q.answers[0]
    await answer(host, top.label)
    const hostTile = host.locator('.answer-board li').first()
    await expect(hostTile.locator('strong')).toHaveText(top.label)
    await expect(guest.locator('.answer-board li[aria-label]')).toHaveCount(q.answers.length)
    if (round === 1) {
      await host.reload()
      await phase(host, 'guess', round)
      await expect(hostTile.locator('strong')).toHaveText(top.label)
      await screenshot(host, info, 'individual-board-desktop')
    }
    await Promise.all([strikeOut(host), strikeOut(guest)])
    await Promise.all([phase(host, 'reveal', round), phase(guest, 'reveal', round)])
    await expect(guest.locator('.answer-board li strong')).toHaveCount(q.answers.length)
    score += top.points * round
    await button(host, 'Next').click()
  }
  await phase(host, 'finished')
  await expect(stage(host).getByRole('heading', { name: 'Terry wins!' })).toBeVisible()
  await expect(stage(host).locator('.standings li').first().locator('strong')).toHaveText(String(score))
  await button(host, 'Play again').click()
  await Promise.all([phase(host, 'guess', 1), phase(guest, 'guess', 1)])
  await expect(host.locator('.answer-board li strong')).toHaveCount(0)
})

test('two families resolve both steal outcomes and win Fast Money with one returning player', async ({ party: { host, guest } }, info) => {
  await joinRoom(host, guest, 'families')
  await expect(button(host, 'Join Gold')).toHaveAttribute('aria-pressed', 'true')
  await expect(button(guest, 'Join Blue')).toHaveAttribute('aria-pressed', 'true')
  await button(host, 'Start game').click()
  let score = 0
  const mainPrompts = new Set<string>()

  for (let round = 1; round <= 3; round++) {
    await Promise.all([phase(host, 'faceoff', round), phase(guest, 'faceoff', round)])
    const q = await card(host)
    mainPrompts.add(q.prompt)
    await button(host, 'Buzz in').click()
    await answer(host, q.answers[0].label)
    await phase(host, 'play-pass')
    if (round === 1) {
      await button(host, 'Pass').click()
      await phase(guest, 'turn')
      await screenshot(guest, info, 'family-board-mobile')
      await strikeOut(guest)
      await phase(host, 'steal')
      await answer(host, q.answers[1].label)
      score += q.answers[0].points
    } else if (round === 2) {
      await button(host, 'Play').click()
      await phase(host, 'turn')
      await strikeOut(host)
      await phase(guest, 'steal')
      await answer(guest, miss)
      score += q.answers[0].points * round
    } else {
      await button(host, 'Play').click()
      await phase(host, 'turn')
      for (const other of q.answers.slice(1)) await answer(host, other.label)
      score += q.answers.reduce((sum, entry) => sum + entry.points * round, 0)
    }
    await phase(host, 'reveal', round)
    await expect(stage(host).getByRole('status')).toContainText('gold family takes')
    await button(host, 'Next').click()
  }
  expect(mainPrompts.size).toBe(3)
  const bonusPrompts: string[] = []
  let total = 0
  for (const pass of [1, 2]) {
    for (let n = 0; n < 5; n++) {
      await phase(host, 'bonus')
      await expect(stage(host)).toContainText('Pass ' + pass + ' · Question ' + (n + 1) + ' of 5')
      await expect(guest.getByRole('textbox', { name: 'Your answer' })).toHaveCount(0)
      const q = await card(host)
      if (pass === 1) bonusPrompts.push(q.prompt)
      else expect(q.prompt).toBe(bonusPrompts[n])
      if (pass === 2 && n === 0) {
        await answer(host, q.answers[0].label)
        await expect(stage(host).getByRole('status')).toContainText('Duplicate answer')
        await expect(prompt(host)).toHaveText(q.prompt)
      }
      if (pass === 1 && n === 0) {
        const input = host.getByRole('textbox', { name: 'Your answer' })
        await input.fill(q.answers[0].label)
        await input.press('Enter')
        await expect(stage(host)).toContainText('Pass 1 · Question 2 of 5')
        await expect(input).toBeFocused()
      } else {
        await answer(host, q.answers[pass - 1].label)
      }
      total += q.answers[pass - 1].points
    }
  }
  expect(new Set([...mainPrompts, ...bonusPrompts]).size).toBe(8)
  await Promise.all([phase(host, 'bonus-reveal'), phase(guest, 'bonus-reveal')])
  expect(total).toBeGreaterThanOrEqual(200)
  await expect(stage(guest)).toContainText(total + ' / 200')
  await expect(stage(guest).locator('.bonus-row')).toHaveCount(5)
  await button(guest, 'Next').click()
  await phase(host, 'finished')
  await expect(stage(host).getByRole('heading', { name: 'Gold family wins!' })).toBeVisible()
  await expect(stage(host).locator('.standings li').first().locator('strong')).toHaveText(String(score))
  await screenshot(host, info, 'family-results-desktop')
  await button(host, 'Play again').click()
  await Promise.all([phase(host, 'faceoff', 1), phase(guest, 'faceoff', 1)])
})
