import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import type { Server as HttpServer } from 'node:http'
import { Server, type Socket } from 'socket.io'
import type { Action, Player, RoomListing, View } from '../shared/protocol'
import { turnKey } from '../shared/protocol'
import { Match } from './match'
import type { Question } from './questions'

const CAPACITY = 10
const RECONNECT_MS = 90_000
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
type Timer = ReturnType<typeof setTimeout>
type Session = { id: string; socket?: Socket; room?: Room; expiry?: Timer }
type Member = { player: Player; session: Session }
type Room = {
  info: RoomListing
  listed: boolean
  host: string
  members: Member[]
  messages: View['messages']
  match?: Match
  roster?: Player[]
  timer?: Timer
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
        code: bounded(a.code, 6, 'Room code').toUpperCase(),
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
  return { ...room.info, count: room.members.length, playing: !!room.match }
}

export function attachParty(http: HttpServer, deck: Question[]) {
  const io = new Server(http, {
    maxHttpBufferSize: 8_192,
    allowRequest(req, accept) {
      try {
        const origin = req.headers.origin
        accept(null, !origin || new URL(origin).host === req.headers.host)
      } catch {
        accept(null, false)
      }
    },
  })
  const rooms = new Map<string, Room>()
  const sessions = new Map<string, Session>()
  const publicRooms = () =>
    [...rooms.values()].filter((r) => r.listed).map(listing)
  const lobby = () => io.emit('lobby', publicRooms())

  function publish(room: Room) {
    const now = Date.now()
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
    clearTimeout(room.timer)
    const deadline = room.match?.view(room.host, now).deadline
    if (deadline != null) {
      room.timer = setTimeout(
        () => {
          room.match?.tick(Date.now())
          publish(room)
        },
        Math.max(1, deadline - now),
      )
    }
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
      clearTimeout(room.timer)
      rooms.delete(room.info.code)
    } else {
      if (room.host === session.id)
        room.host = (
          room.members.find((m) => m.player.online) ?? room.members[0]
        ).player.id
      const hasOpponents =
        room.members.length >= 2 &&
        (room.info.mode !== 'families' ||
          new Set(room.members.map((m) => m.player.team)).size === 2)
      if (room.match && !hasOpponents) {
        room.match = undefined
        room.roster = undefined
        room.messages.push({
          id: randomUUID(),
          name: 'Studio',
          text: 'A player left the match. The room is open for a new game.',
        })
      } else if (room.match) {
        room.match.depart(session.id, Date.now())
      }
      publish(room)
    }
    lobby()
  }

  function enter(room: Room, session: Session, name: string) {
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
            { length: 6 },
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
        room.messages.push({ id: randomUUID(), name: me.name, text: a.text })
        room.messages = room.messages.slice(-50)
        break
      case 'start':
      case 'rematch': {
        if (room.host !== me.id)
          throw new Error('Only the room host can start the match.')
        const phase = room.match?.view(me.id, Date.now()).phase
        if (a.type === 'rematch' ? phase !== 'finished' : !!phase)
          throw new Error('The room is already playing.')
        const players = room.members.map((m) => m.player)
        if (players.length < 2 || players.some((p) => !p.online))
          throw new Error(
            'At least two players must join and everyone must be connected.',
          )
        if (
          room.info.mode === 'families' &&
          new Set(players.map((p) => p.team)).size < 2
        )
          throw new Error('Each family needs a player.')
        room.match = new Match(
          room.info.mode,
          players,
          shuffle(deck),
          Date.now(),
        )
        room.roster = players
        lobby()
        break
      }
      default:
        if (!room.match) throw new Error('Start a match first.')
        if (
          expected !== undefined &&
          expected !== turnKey(room.match.view(me.id, Date.now()))
        ) {
          throw new Error('The turn has changed. Check the current board.')
        }
        room.match.act(me.id, a, Date.now())
    }
    publish(room)
  }

  io.on('connection', (socket) => {
    const supplied = socket.handshake.auth.token
    const token =
      typeof supplied === 'string' && sessions.has(supplied)
        ? supplied
        : randomBytes(32).toString('hex')
    const session = sessions.get(token) ?? ({ id: randomUUID() } as Session)
    sessions.set(token, session)
    const previous = session.socket
    session.socket = socket
    previous?.disconnect(true)
    clearTimeout(session.expiry)
    socket.emit('session', token)
    socket.emit('lobby', publicRooms())
    if (session.room) {
      session.room.members.find((m) => m.session === session)!.player.online =
        true
      publish(session.room)
    } else socket.emit('view', null)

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
        handle(session, action, (payload as { expected?: unknown }).expected)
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
      }, RECONNECT_MS)
      session.expiry.unref()
    })
  })

  return {
    async close() {
      await io.close()
      for (const room of rooms.values()) clearTimeout(room.timer)
      for (const session of sessions.values()) clearTimeout(session.expiry)
    },
  }
}
