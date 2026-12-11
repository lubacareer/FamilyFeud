import { expect, test } from '@playwright/test'
import { io } from 'socket.io-client'
import type { View } from '../shared/protocol'

test('a device five minutes ahead sees the same timed round', async ({ page, baseURL }) => {
  const host = io(baseURL!, { autoConnect: false })
  let latest: View | null = null
  host.on('view', (view: View | null) => { latest = view })
  try {
    await new Promise<void>(resolve => host.once('connect', resolve).connect())
    await host.timeout(3000).emitWithAck('act', {
      type: 'create', name: 'Clock test', nickname: 'Clock host', mode: 'head-to-head', listed: false, chat: false,
    })
    const room = latest as View | null
    expect(room).not.toBeNull()
    await page.clock.setFixedTime(new Date(Date.now() + 300_000))
    await page.goto('/?room=' + room!.room.code)
    await page.getByLabel('Nickname').fill('Clock guest')
    await page.getByRole('button', {name:'Join room', exact:true}).click()
    await expect(page.getByTestId('room-code')).toHaveText(room!.room.code)
    await host.timeout(3000).emitWithAck('act', {type:'start'})
    await expect(page.getByRole('timer')).toHaveAttribute('aria-label', /^(?:5[0-9]|60) seconds remaining$/)
  } finally {
    host.disconnect()
  }
})
