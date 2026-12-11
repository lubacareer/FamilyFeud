import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { io as connect, type Socket } from 'socket.io-client'
import type { Action, RoomListing, View } from '../shared/protocol'
import { attachParty, systemGameClock } from '../server/rooms'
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
  const clock = { ...systemGameClock }
  let address: string
  let party: ReturnType<typeof attachParty>
  const clients: Socket[] = []
  const states = new Map<Socket, View | null>()
  const lists = new Map<Socket, RoomListing[]>()
  const tokens = new Map<Socket, string>()
  beforeEach(async () => {
    const http = createServer()
    party = attachParty(http, deck, { clock })
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    address = 'http://127.0.0.1:' + (http.address() as AddressInfo).port
  })
  afterEach(async () => {
    for (const client of clients.splice(0)) client.disconnect()
    await party.close()
    vi.restoreAllMocks()
    states.clear()
    tokens.clear()
    lists.clear()
  })
  function newClient(token?: string) {
    const client = connect(address, {
      autoConnect: false,
      transports: ['websocket'],
      auth: { token },
    })
    clients.push(client)
    client.on('session', (next: string) => tokens.set(client, next))
    client.on('view', (view: View | null) => states.set(client, view))
    client.on('lobby', (list: RoomListing[]) => lists.set(client, list))
    return client
  }
  async function guest(token?: string) {
    const client = newClient(token)
    client.connect()
    await expect.poll(() => states.has(client) && lists.has(client)).toBe(true)
    return client
  }
  function tryResume(client: Socket): Promise<boolean> {
    return new Promise((resolve, reject) => {
      function cleanup() {
        client.off('view', accepted)
        client.off('connect_error', denied)
      }
      function accepted() {
        cleanup()
        resolve(true)
      }
      function denied(error: Error & { data?: { code?: string } }) {
        cleanup()
        if (error.data?.code === 'SEAT_IN_USE') resolve(false)
        else reject(error)
      }
      client.once('view', accepted).once('connect_error', denied).connect()
    })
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
    const observer = await guest()
    expect(lists.get(observer)).toEqual([])
    expect(code).toMatch(/^[A-Z2-9]{10}$/)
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
  it('keeps the original seat when a duplicate tab presents its active token', async () => {
    const first = await guest()
    await send(first, create(true))
    const duplicate = newClient(tokens.get(first))
    expect(await tryResume(duplicate)).toBe(false)
    expect(tokens.has(duplicate)).toBe(false)
    expect(first.connected).toBe(true)
    expect(
      await send(first, { type: 'chat', text: 'still here' }),
    ).toMatchObject({ ok: true })
    duplicate.auth = { token: null }
    duplicate.connect()
    await expect.poll(() => states.has(duplicate)).toBe(true)
    expect(states.get(duplicate)).toBeNull()
    expect(tokens.get(duplicate)).not.toBe(tokens.get(first))
  })
  it('acknowledges the same guess retry once while allowing a fresh guess', async () => {
    const first = await guest()
    const peer = await guest()
    await send(first, { ...create(true), mode: 'head-to-head' })
    await send(peer, {
      type: 'join',
      code: states.get(first)!.room.code,
      nickname: 'Jen',
    })
    await send(first, { type: 'start' })
    const miss = { type: 'guess', text: 'unranked', requestId: 'same-guess' }
    expect((await send(first, miss)).ok).toBe(true)
    expect((await send(first, miss)).ok).toBe(true)
    expect(states.get(first)!.match!.strikes).toBe(1)
    await send(first, { ...miss, requestId: 'fresh-guess' })
    expect(states.get(first)!.match!.strikes).toBe(2)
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
    await expect.poll(() => states.get(host)?.match?.phase).toBe('guess')
    // Bank a completed round before saving the partially revealed second board.
    await send(peer, { type: 'guess', text: 'sun' })
    for (let strike = 0; strike < 3; strike++) {
      await send(peer, { type: 'guess', text: 'unranked' })
      await send(host, { type: 'guess', text: 'unranked' })
    }
    expect(await send(host, { type: 'advance' })).toMatchObject({ ok: true })
    await expect.poll(() => states.get(peer)?.match?.round).toBe(2)
    expect(states.get(peer)!.match!.scores[states.get(peer)!.selfId]).toBe(40)
    const opponentUpdate = new Promise<View>(resolve => host.once('view', resolve))
    expect(await send(peer, { type: 'guess', text: 'moon' })).toMatchObject({
      ok: true,
    })
    const opponentView = await opponentUpdate
    expect(opponentView.match?.board).toEqual([null, null, null, null])
    expect(JSON.stringify(opponentView)).not.toMatch(/moon|aliases|token/i)
    const before = states.get(peer)!
    expect(before.match?.board[1]).toEqual({ label: 'Moon', points: 30 })
    const token = tokens.get(peer)
    // A replacement connection can reach the server before the old socket's disconnect.
    const back = newClient(token)
    expect(await tryResume(back)).toBe(false)
    peer.disconnect()
    await expect.poll(() => states.get(host)?.players.find(player => player.id === before.selfId)?.online).toBe(false)
    expect(await tryResume(back)).toBe(true)
    expect(tokens.get(back)).toBe(token)
    expect(states.get(back)!.selfId).toBe(before.selfId)
    expect(states.get(back)!.match!.board).toEqual(before.match!.board)
    expect(states.get(back)!.match!.bank).toBe(60)
    expect(states.get(back)!.match!.scores).toEqual(before.match!.scores)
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
  it.each(['bonus', 'bonus-reveal'] as const)('finishes Fast Money when the losing family leaves during %s and reopens for new opponents', async departurePhase => {
    const loser = await guest()
    const winner = await guest()
    await send(loser, create(true))
    const code = states.get(loser)!.room.code
    await send(winner, { type: 'join', code, nickname: 'Sam' })
    await send(loser, { type: 'start' })
    for (let round = 1; round <= 3; round++) {
      await send(winner, { type: 'buzz' })
      await send(winner, { type: 'guess', text: 'Sun' })
      await send(winner, { type: 'choice', play: false })
      for (let miss = 0; miss < 3; miss++) await send(loser, { type: 'guess', text: 'unranked' })
      await send(winner, { type: 'guess', text: 'Moon' })
      await send(loser, { type: 'advance' })
    }
    await expect.poll(() => states.get(winner)?.match?.phase).toBe('bonus')
    async function leaveDuring(phase: typeof departurePhase) {
      if (departurePhase !== phase) return
      expect((await send(loser, { type: 'leave' })).ok).toBe(true)
      await expect.poll(() => states.get(winner)?.room.count).toBe(1)
      expect(states.get(winner)?.match?.phase).toBe(phase)
      expect(states.get(winner)?.players.find(p => p.name === 'Jo')?.departed).toBe(true)
    }
    await leaveDuring('bonus')
    for (const label of ['Sun', 'Moon']) {
      for (let i = 0; i < 5; i++)
        expect((await send(winner, { type: 'guess', text: label })).ok).toBe(true)
    }
    await leaveDuring('bonus-reveal')
    expect((await send(winner, { type: 'advance' })).ok).toBe(true)
    expect(states.get(winner)?.match).toMatchObject({ phase: 'finished', winners: ['blue'], bonus: { total: 350 } })
    expect((await send(winner, { type: 'rematch' })).ok).toBe(true)
    expect(states.get(winner)).toMatchObject({ match: null, room: { code, playing: false, count: 1 } })
    expect((await send(loser, { type: 'join', code, nickname: 'Jo' })).ok).toBe(true)
    expect((await send(winner, { type: 'start' })).ok).toBe(true)
    expect(states.get(winner)?.match?.phase).toBe('faceoff')
  })

  it('counts Studio notices and chat messages toward the same fifty-entry history', async () => {
    const host = await guest()
    const peer = await guest()
    await send(host, create(true))
    await send(peer, { type: 'join', code: states.get(host)!.room.code, nickname: 'Sol' })
    for (let i = 0; i < 50; i++) {
      expect((await send(i % 2 === 0 ? host : peer, { type: 'chat', text: 'Post ' + i })).ok).toBe(true)
    }
    await send(host, { type: 'start' })
    await send(peer, { type: 'leave' })
    await expect.poll(() => states.get(host)?.match).toBeNull()
    const messages = states.get(host)!.messages
    expect(messages.at(-1)?.name).toBe('Studio')
    expect(messages).toHaveLength(50)
    expect(messages[0].text).toBe('Post 1')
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

  it('starts solo immediately, never advertises it, restores the human and discards the room on leave', async () => {
    const human = await guest()
    const outsider = await guest()
    expect(
      await send(human, { type: 'solo', mode: 'head-to-head', nickname: 'Jo' }),
    ).toMatchObject({ ok: true })
    const state = states.get(human)!
    expect(state).toMatchObject({
      selfId: state.hostId,
      listed: false,
      room: { solo: true, playing: true, chat: false, capacity: 2, count: 2 },
      match: { phase: 'guess', round: 1 },
      players: [
        { id: state.selfId, name: 'Jo', team: 'gold', online: true },
        { team: 'blue', online: true, computer: true },
      ],
    })
    // A new connection receives the current lobby, independent of any earlier broadcasts.
    const observer = await guest()
    expect(lists.get(observer)).toEqual([])
    expect(
      await send(outsider, {
        type: 'join',
        code: state.room.code,
        nickname: 'Robin',
      }),
    ).toMatchObject({ ok: false })
    expect(await send(human, { type: 'chat', text: 'hello' })).toMatchObject({
      ok: false,
    })
    expect(await send(human, { type: 'guess', text: 'Sun' })).toMatchObject({
      ok: true,
    })
    const token = tokens.get(human)!
    // The solo table has no human observer. Only a server-confirmed resume witnesses its release.
    const restored = newClient(token)
    human.disconnect()
    await expect.poll(() => tryResume(restored)).toBe(true)
    expect(tokens.get(restored)).toBe(token)
    expect(states.get(restored)).toMatchObject({
      selfId: state.selfId,
      players: state.players,
      room: { code: state.room.code },
      match: { board: [{ label: 'Sun', points: 40 }, null, null, null] },
    })
    expect(await send(restored, { type: 'leave' })).toMatchObject({ ok: true })
    expect(states.get(restored)).toBeNull()
    expect(
      await send(restored, { type: 'solo', mode: 'families', nickname: 'Jo' }),
    ).toMatchObject({ ok: true })
    expect(states.get(restored)!.room.code).not.toBe(state.room.code)
  })

  it('runs CPU family face-offs on the server timer and cancels pending input on leave', async () => {
    const { ComputerOpponent } = await import('../server/computer')
    let now = 1_000_000
    const timers = new Map<() => void, number>()
    vi.spyOn(clock, 'now').mockImplementation(() => now)
    vi.spyOn(clock, 'schedule').mockImplementation((run, delay) => {
      timers.set(run, now + delay)
      return () => { timers.delete(run) }
    })
    function advanceBy(ms: number) {
      now += ms
      for (const [run, due] of timers) {
        if (due > now) continue
        timers.delete(run)
        run()
      }
    }
    vi.spyOn(ComputerOpponent.prototype, 'delay')
      .mockReturnValue(300)
      .mockReturnValueOnce(10)
    const decision = vi.spyOn(ComputerOpponent.prototype, 'decide')
    const human = await guest()
    expect(
      await send(human, { type: 'solo', mode: 'families', nickname: 'Jo' }),
    ).toMatchObject({ ok: true })
    const cpu = states.get(human)!.players.find((p) => p.computer)!
    expect(states.get(human)!.match).toMatchObject({
      phase: 'faceoff',
      canBuzz: true,
    })
    advanceBy(9)
    expect(decision).not.toHaveBeenCalled()
    const buzzed = new Promise<View>((resolve) => human.once('view', resolve))
    advanceBy(1)
    expect((await buzzed).match?.activeId).toBe(cpu.id)
    expect(decision).toHaveBeenCalledTimes(1)
    expect(timers.size).toBe(1)
    expect(await send(human, { type: 'leave' })).toMatchObject({ ok: true })
    expect(timers.size).toBe(0)
    advanceBy(350)
    expect(decision).toHaveBeenCalledTimes(1)
  })

  it('keeps the original computer thinking deadline across human guesses', async () => {
    const { ComputerOpponent } = await import('../server/computer')
    const delay = vi
      .spyOn(ComputerOpponent.prototype, 'delay')
      .mockReturnValue(10_000)
    const human = await guest()
    expect(
      await send(human, { type: 'solo', mode: 'head-to-head', nickname: 'Jo' }),
    ).toMatchObject({ ok: true })
    for (let i = 0; i < 3; i++)
      await send(human, { type: 'guess', text: 'Sun' })
    expect(delay).toHaveBeenCalledTimes(1)
  })

  it('plays three individual CPU rounds and starts a fresh brain on rematch', async () => {
    const { ComputerOpponent } = await import('../server/computer')
    vi.spyOn(ComputerOpponent.prototype, 'delay').mockReturnValue(5)
    const decision = vi.spyOn(ComputerOpponent.prototype, 'decide')
    const human = await guest()
    expect(
      await send(human, { type: 'solo', mode: 'head-to-head', nickname: 'Jo' }),
    ).toMatchObject({ ok: true })
    for (let round = 1; round <= 3; round++) {
      for (let i = 0; i < 3; i++)
        expect(
          (await send(human, { type: 'guess', text: 'no such answer' })).ok,
        ).toBe(true)
      await expect.poll(() => states.get(human)?.match?.phase).toBe('reveal')
      expect((await send(human, { type: 'advance' })).ok).toBe(true)
    }
    expect(states.get(human)!.match?.phase).toBe('finished')
    const firstBrain = decision.mock.instances[0]
    expect((await send(human, { type: 'rematch' })).ok).toBe(true)
    expect(states.get(human)!.match).toMatchObject({
      phase: 'guess',
      round: 1,
      bank: 0,
    })
    await expect.poll(() => decision.mock.instances.at(-1)).not.toBe(firstBrain)
  })
})
