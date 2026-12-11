import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import type { Server as HttpServer } from 'node:http'
import { Server, type Socket } from 'socket.io'
import type { Action, Player, RoomListing, View } from '../shared/protocol'
import { SEAT_GRACE_MS, SEAT_IN_USE, turnKey } from '../shared/protocol'
import { AddressBudget } from './admission'
import { ProxyPolicy } from './proxy'
import { Match } from './match'
import { ComputerOpponent } from './computer'
import type { Question } from './questions'

const CAPACITY = 10
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const MAX_ROOMS = 256
const MAX_SESSIONS = 1024
const ACTION_HISTORY = 384 // More than ten seconds at the per-connection action limit.
const LOBBY_UPDATE_MS = 100
const MESSAGE_HISTORY = 50
type Timer = ReturnType<typeof setTimeout>
type GameClock = {
  now(): number
  schedule(run: () => void, delay: number): () => void
}
export const systemGameClock: GameClock = {
  now: () => Date.now(),
  schedule(run, delay) {
    const timer = setTimeout(run, delay)
    return () => clearTimeout(timer)
  },
}
type Session = {
  id: string
  socket?: Socket
  pendingResume?: Socket
  room?: Room
  expiry?: Timer
  completed: Set<string>
}
type Member = { player: Player; session: Session }
type ComputerSeat = {
  player: Player
  brain: ComputerOpponent
  pending?: { turn: string; due: number }
}
type Room = {
  info: RoomListing
  listed: boolean
  host: string
  members: Member[]
  messages: View['messages']
  match?: Match
  roster?: Player[]
  bot?: ComputerSeat
  cancelTimer?: () => void
}

function bounded(value: unknown, max: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Error(label + ' must contain 1–' + max + ' characters.')
  }
  return value.trim()
}

function parseAction(value: unknown): Action {
  if (!value || typeof value !== 'object' || !('type' in value))
    throw new Error('Unknown action.')
  const a = value as Record<string, unknown>
  switch (a.type) {
    case 'solo':
      if (a.mode !== 'head-to-head' && a.mode !== 'families')
        throw new Error('Choose a valid solo mode.')
      return {
        type: 'solo',
        mode: a.mode,
        nickname: bounded(a.nickname, 24, 'Nickname'),
      }
    case 'create':
      if (
        (a.mode !== 'head-to-head' && a.mode !== 'families') ||
        typeof a.listed !== 'boolean' ||
        typeof a.chat !== 'boolean'
      ) {
        throw new Error('Choose valid room settings.')
      }
      return {
        type: a.type,
        mode: a.mode,
        listed: a.listed,
        chat: a.chat,
        nickname: bounded(a.nickname, 24, 'Nickname'),
        name: bounded(a.name, 40, 'Room name'),
      }
    case 'join':
      return {
        type: a.type,
        nickname: bounded(a.nickname, 24, 'Nickname'),
        code: bounded(a.code, 10, 'Room code').toUpperCase(),
      }
    case 'guess':
    case 'chat':
      return {
        type: a.type,
        text: bounded(a.text, a.type === 'chat' ? 250 : 160, 'Text'),
      }
    case 'team':
      if (a.team === 'gold' || a.team === 'blue')
        return { type: a.type, team: a.team }
      break
    case 'choice':
      if (typeof a.play === 'boolean') return { type: a.type, play: a.play }
      break
    case 'start':
    case 'leave':
    case 'rematch':
    case 'buzz':
    case 'advance':
    case 'skip':
      return { type: a.type }
  }
  throw new Error('Unknown action.')
}

function shuffle<T>(source: T[]) {
  const next = [...source]
  for (let i = next.length - 1; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[next[i], next[j]] = [next[j], next[i]]
  }
  return next
}

function listing(room: Room): RoomListing {
  return {
    ...room.info,
    count: room.members.length + (room.bot ? 1 : 0),
    playing: !!room.match,
  }
}

function hasOpponents(room: Room): boolean {
  return !!room.bot || (room.members.length >= 2 &&
    (room.info.mode !== 'families' ||
      new Set(room.members.map(({ player }) => player.team)).size === 2))
}

function postMessage(room: Room, name: string, text: string) {
  room.messages.push({ id: randomUUID(), name, text })
  if (room.messages.length > MESSAGE_HISTORY) room.messages.shift()
}

function reopenRoom(room: Room, message: string) {
  room.match = undefined
  room.roster = undefined
  postMessage(room, 'Studio', message)
}

interface PartyOptions {
  clock?: GameClock
  proxy?: ProxyPolicy
}

export function attachParty(
  http: HttpServer,
  deck: Question[],
  options: PartyOptions = {},
) {
  const proxy = options.proxy ?? new ProxyPolicy()
  const io = new Server(http, {
    maxHttpBufferSize: 8_192,
    allowRequest(req, accept) {
      try {
        const secure =
          'encrypted' in req.socket && req.socket.encrypted === true
        const sameSite = proxy.allowsOrigin(
          req.headers.origin,
          req.headers.host,
          secure,
        )
        accept(null, sameSite && io.engine.clientsCount < MAX_SESSIONS)
      } catch {
        accept(null, false)
      }
    },
  })
  const clock = options.clock ?? systemGameClock
  const rooms = new Map<string, Room>()
  let closing = false
  const sessions = new Map<string, Session>()
  const joins = new AddressBudget(120, 60_000, MAX_SESSIONS)
  const creations = new AddressBudget(60, 60_000, MAX_SESSIONS)
  let lobbyTimer: Timer | undefined
  const publicRooms = () =>
    [...rooms.values()].filter((r) => r.listed).map(listing)
  function lobby() {
    if (lobbyTimer) return
    lobbyTimer = setTimeout(() => {
      lobbyTimer = undefined
      io.emit('lobby', publicRooms())
    }, LOBBY_UPDATE_MS)
  }

  function startMatch(room: Room, computer?: Player) {
    const players = room.members.map((member) => member.player)
    if (computer) players.push(computer)
    if (players.length < 2 || players.some((player) => !player.online))
      throw new Error(
        'At least two players must join and everyone must be connected.',
      )
    if (
      room.info.mode === 'families' &&
      new Set(players.map((player) => player.team)).size < 2
    )
      throw new Error('Each family needs a player.')
    room.match = new Match(room.info.mode, players, shuffle(deck), clock.now())
    room.roster = players
    if (computer) room.bot = { player: computer, brain: new ComputerOpponent() }
  }

  function schedule(room: Room, now: number) {
    room.cancelTimer?.()
    room.cancelTimer = undefined
    const match = room.match
    if (!match || closing) return
    const deadline = match.view(room.host, now).deadline
    if (deadline === null) return
    const bot = room.bot
    if (bot) {
      const view = match.view(bot.player.id, now)
      if (view.canBuzz || view.canGuess || view.canChoose) {
        const turn = turnKey(view)
        if (bot.pending?.turn !== turn)
          bot.pending = { turn, due: now + bot.brain.delay(view) }
      } else bot.pending = undefined
    }
    const next = Math.min(deadline, bot?.pending?.due ?? Infinity)
    room.cancelTimer = clock.schedule(
      () => {
        if (
          closing ||
          rooms.get(room.info.code) !== room ||
          room.match !== match
        )
          return
        const at = clock.now()
        match.tick(at)
        const pending = bot?.pending
        if (bot && pending && pending.due <= at) {
          bot.pending = undefined
          const current = match.view(bot.player.id, at)
          if (
            turnKey(current) === pending.turn &&
            (current.canBuzz || current.canChoose || current.canGuess)
          ) {
            const action = bot.brain.decide(match, bot.player.id, at)
            if (action) match.act(bot.player.id, action, at)
          }
        }
        publish(room)
      },
      Math.max(1, next - now),
    )
  }

  function publish(room: Room) {
    const now = clock.now()
    const players = room.roster ?? room.members.map((m) => m.player)
    for (const { player, session } of room.members) {
      if (!session.socket) continue
      const view: View = {
        selfId: player.id,
        hostId: room.host,
        room: listing(room),
        listed: room.listed,
        players,
        messages: room.messages,
        match: room.match?.view(player.id, now) ?? null,
      }
      session.socket.emit('view', view, now)
    }
    schedule(room, now)
  }

  function leave(session: Session) {
    const room = session.room
    if (!room) return
    session.room = undefined
    const departing = room.members.find((m) => m.session === session)
    if (departing) departing.player.online = false
    room.members = room.members.filter((m) => m.session !== session)
    session.socket?.emit('view', null)
    if (!room.members.length) {
      room.cancelTimer?.()
      rooms.delete(room.info.code)
    } else {
      if (room.host === session.id)
        room.host = (
          room.members.find((m) => m.player.online) ?? room.members[0]
        ).player.id
      if (room.match) {
        const now = clock.now()
        const state = room.match.view(room.host, now)
        const winnerCanFinishBonus = state.bonus && room.members.some(
          ({ player }) => state.winners.includes(player.team),
        )
        if (hasOpponents(room) || winnerCanFinishBonus || state.phase === 'finished') {
          room.match.depart(session.id, now)
        } else {
          reopenRoom(room, 'A player left the match. The room is open for a new game.')
        }
      }
      publish(room)
    }
    lobby()
  }

  function enter(room: Room, session: Session, name: string) {
    if (room.info.solo) throw new Error('Solo rooms do not accept guests.')
    if (
      room.members.some(
        ({ player }) => player.name.toLowerCase() === name.toLowerCase(),
      )
    )
      throw new Error('That nickname is taken in this room.')
    if (room.match || room.members.length >= CAPACITY)
      throw new Error('This room is already playing or full.')
    const gold = room.members.filter((m) => m.player.team === 'gold').length
    const player: Player = {
      id: session.id,
      name,
      online: true,
      team: gold <= room.members.length - gold ? 'gold' : 'blue',
    }
    room.members.push({ player, session })
    session.room = room
    lobby()
    publish(room)
  }

  function handle(session: Session, a: Action, expected?: unknown) {
    const room = session.room
    if (a.type === 'solo') {
      if (room) throw new Error('Leave your current room first.')
      const human: Player = {
        id: session.id,
        name: a.nickname,
        team: 'gold',
        online: true,
      }
      const computer: Player = {
        id: randomUUID(),
        name:
          a.nickname.toLowerCase() === 'computer'
            ? 'Studio Computer'
            : 'Computer',
        team: 'blue',
        online: true,
        computer: true,
      }
      const target: Room = {
        info: {
          code: randomUUID(),
          name: 'Solo practice',
          mode: a.mode,
          solo: true,
          playing: false,
          chat: false,
          capacity: 2,
          count: 0,
        },
        listed: false,
        host: human.id,
        members: [{ player: human, session }],
        messages: [],
      }
      startMatch(target, computer)
      rooms.set(target.info.code, target)
      session.room = target
      publish(target)
      return
    }
    if (a.type === 'create' || a.type === 'join') {
      if (room) throw new Error('Leave your current room first.')
      if (a.type === 'join') {
        const target = rooms.get(a.code)
        if (!target) throw new Error('That room code was not found.')
        enter(target, session, a.nickname)
      } else {
        let code: string
        do {
          code = Array.from(
            { length: a.listed ? 6 : 10 },
            () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
          ).join('')
        } while (rooms.has(code))
        const info = {
          code,
          name: a.name,
          mode: a.mode,
          chat: a.chat,
          count: 0,
          playing: false,
          capacity: CAPACITY,
        }
        const target: Room = {
          info,
          listed: a.listed,
          host: session.id,
          members: [],
          messages: [],
        }
        rooms.set(code, target)
        enter(target, session, a.nickname)
      }
      return
    }
    if (!room) throw new Error('Join a room first.')
    const me = room.members.find((m) => m.session === session)!.player
    switch (a.type) {
      case 'leave':
        leave(session)
        return
      case 'team':
        if (room.match || room.info.mode !== 'families')
          throw new Error('Choose a family before the match starts.')
        if (
          me.team !== a.team &&
          room.members.filter((m) => m.player.team === a.team).length >= 5
        )
          throw new Error('That family is full.')
        me.team = a.team
        break
      case 'chat':
        if (!room.info.chat) throw new Error('Chat is disabled in this room.')
        postMessage(room, me.name, a.text)
        break
      case 'start':
      case 'rematch': {
        if (room.host !== me.id)
          throw new Error('Only the room host can start the match.')
        const phase = room.match?.view(me.id, clock.now()).phase
        if (a.type === 'rematch' ? phase !== 'finished' : !!phase)
          throw new Error('The room is already playing.')
        if (a.type === 'rematch' && !hasOpponents(room)) {
          reopenRoom(room, 'The room is open for new opponents.')
        } else {
          startMatch(room, room.bot?.player)
        }
        lobby()
        break
      }
      default:
        if (!room.match) throw new Error('Start a match first.')
        if (
          expected !== undefined &&
          expected !== turnKey(room.match.view(me.id, clock.now()))
        ) {
          throw new Error('The turn has changed. Check the current board.')
        }
        room.match.act(me.id, a, clock.now())
    }
    publish(room)
  }

  io.use((socket, next) => {
    const token = socket.handshake.auth.token
    const prior = typeof token === 'string' ? sessions.get(token) : undefined
    if (!prior) return next()
    if (prior.socket || prior.pendingResume) {
      return next(Object.assign(new Error('This seat has an active connection.'), { data: { code: SEAT_IN_USE } }))
    }
    // Socket.IO finishes namespace admission on the next tick. Only one resume may claim this gap.
    prior.pendingResume = socket
    socket.conn.once('close', () => {
      if (prior.pendingResume === socket) delete prior.pendingResume
    })
    next()
  })

  io.on('connection', (socket) => {
    const supplied = socket.handshake.auth.token
    const prior =
      typeof supplied === 'string' ? sessions.get(supplied) : undefined
    const resumable = prior && !prior.socket
    if (!resumable && sessions.size >= MAX_SESSIONS) {
      socket.disconnect(true)
      return
    }
    const token = resumable
      ? (supplied as string)
      : randomBytes(32).toString('hex')
    const session: Session = resumable
      ? prior
      : { id: randomUUID(), completed: new Set() }
    sessions.set(token, session)
    delete session.pendingResume
    session.socket = socket
    socket.once('clock', (ack: unknown) => {
      if (typeof ack === 'function') ack(clock.now())
    })
    clearTimeout(session.expiry)
    socket.emit('session', token)
    socket.emit('lobby', publicRooms())
    if (session.room) {
      session.room.members.find((m) => m.session === session)!.player.online =
        true
      publish(session.room)
    } else socket.emit('view', null)

    const budgetAddress = proxy.clientAddress(
      socket.handshake.address,
      socket.handshake.headers['x-forwarded-for'],
    )
    let count = 0
    let windowStart = Date.now()
    socket.on('act', (payload: unknown, ack: unknown) => {
      if (typeof ack !== 'function' || session.socket !== socket) return
      try {
        if (Date.now() - windowStart >= 1_000) {
          count = 0
          windowStart = Date.now()
        }
        if (++count > 30)
          throw new Error('Too many actions. Try again in a moment.')
        const action = parseAction(payload)
        const { requestId } = payload as { requestId?: unknown }
        if (
          requestId !== undefined &&
          (typeof requestId !== 'string' ||
            !requestId.length ||
            requestId.length > 96)
        ) {
          throw new Error('Invalid action identifier.')
        }
        if (typeof requestId === 'string' && session.completed.has(requestId)) {
          ack({ ok: true })
          return
        }
        if (action.type === 'create' || action.type === 'solo') {
          if (
            rooms.size >= MAX_ROOMS ||
            !creations.take(budgetAddress, Date.now())
          ) {
            throw new Error(
              'The studio is busy. Please try creating a room again shortly.',
            )
          }
        }
        if (
          action.type === 'join' &&
          !joins.take(budgetAddress, Date.now())
        ) {
          throw new Error('Too many room join attempts. Try again in a minute.')
        }
        handle(session, action, (payload as { expected?: unknown }).expected)
        if (typeof requestId === 'string') {
          if (session.completed.size >= ACTION_HISTORY)
            session.completed.delete(session.completed.values().next().value!)
          session.completed.add(requestId)
        }
        ack({ ok: true })
      } catch (error) {
        ack({
          ok: false,
          error: error instanceof Error ? error.message : 'Action unavailable.',
        })
      }
    })
    socket.on('disconnect', () => {
      if (session.socket !== socket) return
      session.socket = undefined
      if (session.room) {
        session.room.members.find((m) => m.session === session)!.player.online =
          false
        publish(session.room)
      }
      session.expiry = setTimeout(() => {
        leave(session)
        sessions.delete(token)
      }, SEAT_GRACE_MS)
      session.expiry.unref()
    })
  })

  return {
    async close() {
      closing = true
      await io.close()
      clearTimeout(lobbyTimer)
      for (const room of rooms.values()) room.cancelTimer?.()
      for (const session of sessions.values()) clearTimeout(session.expiry)
    },
  }
}
