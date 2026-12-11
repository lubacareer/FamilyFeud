import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { io as connect, type Socket } from 'socket.io-client'
import { ProxyPolicy } from '../server/proxy'
import { attachParty } from '../server/rooms'
import { AddressBudget } from '../server/admission'
import type { Action, View } from '../shared/protocol'

describe('proxy configuration', () => {
  it('validates the canonical public origin and exact proxy peer addresses at startup', () => {
    expect(() => new ProxyPolicy('ftp://studio.example')).toThrow(
      /PUBLIC_ORIGIN/,
    )
    expect(() => new ProxyPolicy('https://studio.example/other')).toThrow(
      /PUBLIC_ORIGIN/,
    )
    expect(() => new ProxyPolicy('https://name@studio.example')).toThrow(
      /PUBLIC_ORIGIN/,
    )
    expect(() => new ProxyPolicy(undefined, 'localhost')).toThrow(
      /TRUSTED_PROXY_IPS/,
    )
    expect(() => new ProxyPolicy(undefined, '10.0.0.0/8')).toThrow(
      /TRUSTED_PROXY_IPS/,
    )
  })

  it('accepts only the configured browser origin across a host rewrite and preserves direct defaults', () => {
    const proxy = new ProxyPolicy('https://Studio.Example:443/', '127.0.0.1')
    expect(proxy.allowsOrigin('https://studio.example', 'internal:3000')).toBe(
      true,
    )
    expect(proxy.allowsOrigin('http://studio.example', 'internal:3000')).toBe(
      false,
    )
    expect(
      proxy.allowsOrigin('https://unrelated.example', 'internal:3000'),
    ).toBe(false)
    expect(proxy.allowsOrigin('null', 'internal:3000')).toBe(false)
    const direct = new ProxyPolicy()
    expect(direct.allowsOrigin('http://localhost:3000', 'localhost:3000')).toBe(
      true,
    )
    expect(direct.allowsOrigin('http://localhost:4000', 'localhost:3000')).toBe(
      false,
    )
    expect(direct.allowsOrigin(undefined, 'localhost:3000')).toBe(true)
  })

  it('attributes a request to the last valid proxy-appended address, using its peer otherwise', () => {
    expect(new ProxyPolicy().clientAddress('::ffff:0:c000:201', undefined)).toBe('::ffff:0:c000:201')
    const policy = new ProxyPolicy(undefined, '127.0.0.1, 2001:db8::1')
    expect(
      policy.clientAddress('::ffff:127.0.0.1', '192.0.2.1, 198.51.100.3'),
    ).toBe('198.51.100.3')
    expect(policy.clientAddress('127.0.0.1', '192.0.2.1, missing')).toBe(
      '127.0.0.1',
    )
    expect(policy.clientAddress('127.0.0.1', undefined)).toBe('127.0.0.1')
    expect(policy.clientAddress('203.0.113.12', '198.51.100.3')).toBe(
      '203.0.113.12',
    )
    expect(
      policy.clientAddress('2001:0db8:0:0:0:0:0:1', '2001:0db8:0:0:0:0:0:2'),
    ).toBe('2001:db8::2')
  })
})

describe('proxied Socket.IO connections', () => {
  let party: ReturnType<typeof attachParty> | undefined
  const sockets: Socket[] = []
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.disconnect()
    await party?.close()
    vi.restoreAllMocks()
  })

  async function start(proxy: ProxyPolicy) {
    const http = createServer()
    party = attachParty(http, [], { proxy })
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve))
    return 'http://127.0.0.1:' + (http.address() as AddressInfo).port
  }
  function open(url: string, extraHeaders: Record<string, string>) {
    const socket = connect(url, {
      autoConnect: false,
      forceNew: true,
      transports: ['websocket'],
      reconnection: false,
      extraHeaders,
    })
    sockets.push(socket)
    return new Promise<Socket>((resolve, reject) => {
      socket.once('view', () => resolve(socket))
      socket.once('connect_error', reject)
      socket.connect()
    })
  }

  it('admits two browser guests through one trusted immediate peer and accounts for create and join independently', async () => {
    const url = await start(
      new ProxyPolicy('https://studio.example', '127.0.0.1'),
    )
    const budget = vi.spyOn(AddressBudget.prototype, 'take')
    const first = await open(url, {
      Origin: 'https://studio.example',
      'X-Forwarded-For': '192.0.2.9, 198.51.100.11',
    })
    const second = await open(url, {
      Origin: 'https://studio.example',
      'X-Forwarded-For': '198.51.100.12',
    })
    const room = new Promise<View>((resolve) => first.once('view', resolve))
    const create: Action = {
      type: 'create',
      name: 'Party',
      nickname: 'Jon',
      mode: 'families',
      chat: false,
      listed: false,
    }
    expect(await first.timeout(2000).emitWithAck('act', create)).toMatchObject({
      ok: true,
    })
    expect(
      await second
        .timeout(2000)
        .emitWithAck('act', {
          type: 'join',
          nickname: 'Meg',
          code: (await room).room.code,
        }),
    ).toMatchObject({ ok: true })
    expect(budget.mock.calls.map(([address]) => address)).toEqual([
      '198.51.100.11',
      '198.51.100.12',
    ])
    await expect(
      open(url, { Origin: 'https://another.example' }),
    ).rejects.toThrow()
  })

  it('keeps the direct socket address for ordinary LAN guests', async () => {
    const url = await start(new ProxyPolicy())
    const budget = vi.spyOn(AddressBudget.prototype, 'take')
    const first = await open(url, {
      Origin: url,
      'X-Forwarded-For': '198.51.100.12',
    })
    expect(
      await first
        .timeout(2000)
        .emitWithAck('act', {
          type: 'create',
          name: 'Party',
          nickname: 'Jen',
          mode: 'families',
          chat: true,
          listed: false,
        }),
    ).toMatchObject({ ok: true })
    expect(budget).toHaveBeenCalledWith('127.0.0.1', expect.any(Number))
  })

  it.each(['create', 'join'] as const)(
    'isolates the %s limit between clients of one proxy',
    async (operation) => {
      const url = await start(
        new ProxyPolicy('https://studio.example', '127.0.0.1'),
      )
      const visitor = (address: string) =>
        open(url, {
          Origin: 'https://studio.example',
          'X-Forwarded-For': address,
        })
      const budgets = new WeakMap<AddressBudget, AddressBudget>()
      const take = AddressBudget.prototype.take
      vi.spyOn(AddressBudget.prototype, 'take').mockImplementation(function (
        this: AddressBudget,
        address,
        now,
      ) {
        let small = budgets.get(this)
        if (!small) {
          small = new AddressBudget(1, 60_000, 10)
          budgets.set(this, small)
        }
        return take.call(small, address, now)
      })

      const create: Action = {
        type: 'create',
        name: 'Party',
        nickname: 'Host',
        mode: 'families',
        chat: false,
        listed: false,
      }
      let code = ''
      if (operation === 'join') {
        const host = await visitor('198.51.100.99')
        const room = new Promise<View>((resolve) => host.once('view', resolve))
        expect(
          await host.timeout(2000).emitWithAck('act', create),
        ).toMatchObject({ ok: true })
        code = (await room).room.code
      }
      const first = await visitor('198.51.100.21')
      const sameAddress = await visitor('198.51.100.21')
      const otherAddress = await visitor('198.51.100.22')
      const act = (socket: Socket, nickname: string) =>
        socket
          .timeout(2000)
          .emitWithAck(
            'act',
            operation === 'create'
              ? { ...create, nickname }
              : { type: 'join', code, nickname },
          )
      expect(await act(first, 'Alex')).toMatchObject({ ok: true })
      expect(await act(sameAddress, 'Jay')).toMatchObject({
        ok: false,
        error: expect.stringMatching(/busy|too many/i),
      })
      expect(await act(otherAddress, 'Rae')).toMatchObject({ ok: true })
    },
  )
})
