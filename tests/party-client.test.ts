import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useParty } from '../shared/useParty'

type Ack = (
  error: Error | null,
  result?: { ok: boolean; error?: string },
) => void
const harness = vi.hoisted(() => ({
  io: vi.fn(),
  setState: vi.fn(),
  cleanup: undefined as undefined | (() => void),
}))
vi.mock('socket.io-client', () => ({ io: harness.io }))
// Run the socket effect without a DOM. Wire events and acknowledgements retain their real ordering.
vi.mock('react', () => ({
  useRef: <T>(initial: T) => ({ current: initial }),
  useState: <T>(initial: T) => [initial, harness.setState],
  useCallback: <T>(fn: T) => fn,
  useEffect: (effect: () => () => void) => {
    harness.cleanup = effect()
  },
}))

function mount() {
  const socket = {
    id: 'client-A',
    connected: true,
    on: vi.fn(),
    timeout: vi.fn(),
    emit: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    removeAllListeners: vi.fn(),
  }
  socket.timeout.mockReturnValue(socket)
  harness.io.mockReturnValue(socket)
  const { act, startAsNewPlayer } = useParty()
  const event = (name: string, ...args: unknown[]) =>
    socket.on.mock.calls.find(([key]) => key === name)![1](...args)
  const auth = () => {
    const finish = vi.fn()
    harness.io.mock.calls[0][0].auth(finish)
    return finish.mock.calls[0][0].token
  }
  const ack = (index: number) => socket.emit.mock.calls[index][2] as Ack
  return { socket, act, startAsNewPlayer, ack, event, auth }
}

describe('party client action delivery', () => {
  it('clears the reconnect notice on a view while preserving ordinary action errors', () => {
    const { socket, act, event } = mount()
    socket.connected = false
    act({ type: 'leave' })
    const reconnect = harness.setState.mock.lastCall![0]
    harness.setState.mockClear()
    event('view', null)
    const update = harness.setState.mock.calls.find(
      ([arg]) => typeof arg === 'function',
    )?.[0]
    expect(update).toBeTypeOf('function')
    expect(update(reconnect)).toBe('')
    expect(update('Incorrect room code.')).toBe('Incorrect room code.')
  })
  beforeEach(() => {
    vi.clearAllMocks()
  })
  afterEach(() => {
    harness.cleanup?.()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('retains the old token during bounded seat-conflict retries and cancels on successful resume', () => {
    vi.useFakeTimers()
    const { event, socket, auth } = mount()
    const denied = Object.assign(new Error('Another connection has this seat.'), { data: { code: 'SEAT_IN_USE' } })
    event('session', 'retained-seat')
    socket.connected = false
    event('connect_error', denied)
    vi.advanceTimersByTime(1000)
    expect(socket.connect.mock.calls.length).toBeGreaterThan(1)
    expect(auth()).toBe('retained-seat')
    event('connect_error', denied)
    event('connect')
    const attempts = socket.connect.mock.calls.length
    vi.advanceTimersByTime(90000)
    expect(socket.connect).toHaveBeenCalledTimes(attempts)
    expect(auth()).toBe('retained-seat')
  })

  it('stops after ninety seconds, then explicitly starts fresh in this tab', () => {
    vi.useFakeTimers()
    const storage = { getItem: vi.fn(() => 'copied-seat'), removeItem: vi.fn(), setItem: vi.fn() }
    vi.stubGlobal('sessionStorage', storage)
    const { event, socket, auth, startAsNewPlayer } = mount()
    expect(auth()).toBe('copied-seat')
    const denied = Object.assign(new Error('Busy seat'), { data: { code: 'SEAT_IN_USE' } })
    socket.connected = false
    socket.connect.mockImplementation(() => event('connect_error', denied))
    event('connect_error', denied)
    vi.advanceTimersByTime(90_000)
    const attempts = socket.connect.mock.calls.length
    expect(attempts).toBeGreaterThan(1)
    vi.advanceTimersByTime(90_000)
    expect(socket.connect).toHaveBeenCalledTimes(attempts)
    expect(auth()).toBe('copied-seat')
    socket.connect.mockImplementation(() => {})
    startAsNewPlayer()
    expect(auth()).toBeNull()
    expect(storage.removeItem).toHaveBeenCalledWith('survey-night.seat')
    expect(socket.connect).toHaveBeenCalledTimes(attempts + 1)
    vi.advanceTimersByTime(90_000)
    expect(socket.connect).toHaveBeenCalledTimes(attempts + 1)
  })

  it.each(['unmount', 'new player'] as const)('cancels scheduled seat retries on %s', (exit) => {
    vi.useFakeTimers()
    const { event, socket, startAsNewPlayer } = mount()
    socket.connected = false
    event('connect_error', { data: { code: 'SEAT_IN_USE' } })
    if (exit === 'unmount') harness.cleanup?.()
    else startAsNewPlayer()
    const attempts = socket.connect.mock.calls.length
    vi.advanceTimersByTime(90_000)
    expect(socket.connect).toHaveBeenCalledTimes(attempts)
  })

  it('retries a lost acknowledgement once with the original action id and gives the next action a new id', () => {
    const { socket, act, ack } = mount()
    act({ type: 'chat', text: 'Ready' })
    const first = socket.emit.mock.calls[0][1]
    expect(first.requestId).toMatch(/^[0-9a-f]{32}$/)
    ack(0)(new Error('ack timeout'))
    expect(socket.emit.mock.calls[1][1]).toEqual(first)
    ack(1)(new Error('ack timeout'))
    expect(socket.emit).toHaveBeenCalledTimes(2)
    expect(harness.setState).toHaveBeenCalledWith(
      expect.stringContaining('did not confirm'),
    )
    act({ type: 'chat', text: 'Ready' })
    expect(socket.emit.mock.calls[2][1].requestId).not.toBe(first.requestId)
    ack(2)(null, { ok: false, error: 'Turn changed' })
    expect(socket.emit).toHaveBeenCalledTimes(3)
    expect(harness.setState).toHaveBeenLastCalledWith('Turn changed')
  })

  it('drops old retries after leaving, changing rooms, replacing a connection or unmounting', () => {
    const { socket, act, ack, event } = mount()
    event('view', { room: { code: 'FIRST' } })
    act({ type: 'chat', text: 'Before leave' })
    act({ type: 'leave' })
    ack(0)(new Error('ack timeout'))
    expect(socket.emit).toHaveBeenCalledTimes(2)
    event('view', null)
    event('view', { room: { code: 'SECOND' } })
    ack(1)(new Error('ack timeout'))
    expect(socket.emit).toHaveBeenCalledTimes(2)
    act({ type: 'chat', text: 'On the network' })
    socket.id = 'client-B'
    ack(2)(new Error('ack timeout'))
    expect(socket.emit).toHaveBeenCalledTimes(3)
    act({ type: 'chat', text: 'Before unmount' })
    harness.cleanup?.()
    ack(3)(new Error('ack timeout'))
    expect(socket.emit).toHaveBeenCalledTimes(4)
  })

  it('retains the seat on reconnect when browser storage is unavailable', () => {
    vi.stubGlobal('sessionStorage', {
      getItem() {
        throw new Error('Storage disabled')
      },
      setItem() {
        throw new Error('Storage disabled')
      },
    })
    const { auth, event, socket, act } = mount()
    expect(auth()).toBeNull()
    event('session', 'resumable-seat')
    expect(auth()).toBe('resumable-seat')
    socket.connected = false
    act({ type: 'leave' })
    expect(socket.emit).not.toHaveBeenCalled()
    expect(harness.setState).toHaveBeenCalledWith(
      expect.stringContaining('Reconnecting'),
    )
  })
})
