import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { io as connect, type Socket } from 'socket.io-client'
import type { Action, RoomListing, View } from '../shared/protocol'
import { attachParty } from '../server/rooms'
import type { Question } from '../server/questions'

const deck: Question[] = Array.from({ length: 20 }, (_, i) => ({
  id: String(i),
  prompt: 'Board ' + i,
  answers: ['Sun', 'Moon', 'Rain', 'Snow'].map((label, j) => ({
    label,
    aliases: [],
    points: [40, 30, 20, 10][j],
  })),
}))

describe('live rooms over independent sockets', () => {
  let address: string
  let party: ReturnType<typeof attachParty>
  const clients: Socket[] = []
  const states = new Map<Socket, View | null>()
  const lists = new Map<Socket, RoomListing[]>()
  const tokens = new Map<Socket, string>()
  beforeEach(async () => {
    const http = createServer()
    party = attachParty(http, deck)
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    address = 'http://127.0.0.1:' + (http.address() as AddressInfo).port
  })
  afterEach(async () => {
    for (const client of clients.splice(0)) client.disconnect()
    await party.close()
    states.clear()
    tokens.clear()
    lists.clear()
  })
  async function guest(token?: string) {
    const client = connect(address, {
      autoConnect: false,
      transports: ['websocket'],
      auth: { token },
    })
    clients.push(client)
    client.on('session', (next: string) => tokens.set(client, next))
    client.on('view', (view: View | null) => states.set(client, view))
    client.on('lobby', (list: RoomListing[]) => lists.set(client, list))
    client.connect()
    await expect.poll(() => states.has(client) && lists.has(client)).toBe(true)
    return client
  }
  const send = (
    s: Socket,
    a: Action | object,
  ): Promise<{ ok: boolean; error?: string }> =>
    s.timeout(2000).emitWithAck('act', a)
  const create = (listed: boolean): Action => ({
    type: 'create',
    nickname: 'Jo',
    name: 'Friday night',
    mode: 'families',
    listed,
    chat: true,
  })
  it('lists only public tables, admits guests by code, and transfers the host seat', async () => {
    const host = await guest()
    const visitor = await guest()
    expect(await send(host, create(false))).toMatchObject({ ok: true })
    const code = states.get(host)!.room.code
    expect(lists.get(visitor)).toEqual([])
    expect(
      await send(visitor, { type: 'join', code, nickname: 'Sam' }),
    ).toMatchObject({ ok: true })
    expect(states.get(visitor)!.players.map((p) => p.team)).toEqual([
      'gold',
      'blue',
    ])
    expect(await send(visitor, { type: 'start' })).toMatchObject({ ok: false })
    expect(await send(host, { type: 'leave' })).toMatchObject({ ok: true })
    await expect
      .poll(() => states.get(visitor)?.hostId)
      .toBe(states.get(visitor)!.selfId)
    expect(await send(visitor, { type: 'start' })).toMatchObject({ ok: false })
    expect(await send(host, create(true))).toMatchObject({ ok: true })
    await expect.poll(() => lists.get(visitor)?.length).toBe(1)
  })
  it('restores a private seat on reconnect and keeps guesses and keys off the wire', async () => {
    const host = await guest()
    const peer = await guest()
    expect(
      await send(host, { ...create(true), mode: 'head-to-head' }),
    ).toMatchObject({ ok: true })
    const code = states.get(host)!.room.code
    await send(peer, { type: 'join', code, nickname: 'Bo' })
    expect(await send(host, { type: 'start' })).toMatchObject({ ok: true })
    expect(await send(peer, { type: 'guess', text: 'moon' })).toMatchObject({
      ok: true,
    })
    expect(JSON.stringify(states.get(host))).not.toMatch(/moon|aliases|token/i)
    const before = states.get(peer)!
    const token = tokens.get(peer)
    peer.disconnect()
    const back = await guest(token)
    expect(states.get(back)!.selfId).toBe(before.selfId)
    expect(states.get(back)!.match!.board).toEqual(before.match!.board)
    const intruder = await guest(before.selfId)
    expect(states.get(intruder)).toBeNull()
    expect(
      await send(intruder, { type: 'join', code, nickname: 'Spectator' }),
    ).toMatchObject({ ok: false })
    expect(await send(back, { type: 'guess', text: [] })).toMatchObject({
      ok: false,
    })
  })
  it('keeps a playable match alive when a host leaves, then reopens an understaffed room', async () => {
    const host = await guest()
    const second = await guest()
    const third = await guest()
    await send(host, create(true))
    const code = states.get(host)!.room.code
    await send(second, { type: 'join', code, nickname: 'Sam' })
    await send(third, { type: 'join', code, nickname: 'Bee' })
    await send(host, { type: 'start' })
    await send(host, { type: 'leave' })
    await expect
      .poll(() => states.get(second)?.hostId)
      .toBe(states.get(second)!.selfId)
    expect(states.get(second)?.match?.phase).toBe('faceoff')
    await expect.poll(() => states.get(third)?.match?.canBuzz).toBe(true)
    expect(
      states.get(third)!.players.find((p) => p.name === 'Jo'),
    ).toMatchObject({ departed: true, online: false })
    expect(states.get(third)!.room.count).toBe(2)
    await send(third, { type: 'leave' })
    await expect.poll(() => states.get(second)?.match).toBeNull()
    expect((await send(host, { type: 'join', code, nickname: 'Jo' })).ok).toBe(
      true,
    )
  })
  it('declines an input submitted from an earlier turn', async () => {
    const host = await guest()
    const peer = await guest()
    await send(host, create(true))
    await send(peer, {
      type: 'join',
      code: states.get(host)!.room.code,
      nickname: 'Sol',
    })
    await send(host, { type: 'start' })
    expect(
      await send(host, { type: 'buzz', expected: 'stale turn' }),
    ).toMatchObject({ ok: false })
    expect(states.get(host)!.match!.canBuzz).toBe(true)
  })
})
