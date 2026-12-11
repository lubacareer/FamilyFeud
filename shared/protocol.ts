export type Mode = 'head-to-head' | 'families'
export const SEAT_GRACE_MS = 90_000
export const SEAT_IN_USE = 'SEAT_IN_USE'
export type Team = 'gold' | 'blue'
export type Phase =
  | 'guess'
  | 'faceoff'
  | 'play-pass'
  | 'turn'
  | 'steal'
  | 'reveal'
  | 'bonus'
  | 'bonus-reveal'
  | 'finished'

export interface Player {
  id: string
  name: string
  team: Team
  online: boolean
  computer?: boolean
  /** A released seat remains in the match history for its name and earned points. */
  departed?: boolean
}

export interface RoomListing {
  /** A private table reserved for one human and a server-controlled opponent. */
  solo?: boolean
  code: string
  name: string
  mode: Mode
  count: number
  capacity: number
  playing: boolean
  chat: boolean
}

export interface MatchView {
  phase: Phase
  turnRevision: number
  round: number
  multiplier: number
  prompt: string
  board: Array<{ label: string; points: number } | null>
  scores: Record<string, number>
  strikes: number
  bank: number
  deadline: number | null
  activeId: string | null
  control: Team | null
  canBuzz: boolean
  canGuess: boolean
  canChoose: boolean
  canAdvance: boolean
  message: string
  winners: string[]
  bonus: {
    pass: number
    index: number
    total: number
    rows: Array<{
      prompt: string
      first: string
      second: string
      points: number
    }>
  } | null
}

export interface View {
  selfId: string
  hostId: string
  room: RoomListing
  listed: boolean
  players: Player[]
  messages: Array<{ id: string; name: string; text: string }>
  match: MatchView | null
}

/** Identifies the prompt and turn on which a player chose an action. */
export function turnKey(match: MatchView): string {
  return [
    match.phase,
    match.turnRevision,
    match.round,
    match.deadline,
    match.activeId,
    match.bonus?.pass,
    match.bonus?.index,
  ].join('/')
}

export type MatchAction =
  | { type: 'buzz' | 'advance' | 'skip' }
  | { type: 'guess'; text: string }
  | { type: 'choice'; play: boolean }

export type Action =
  | MatchAction
  | { type: 'solo'; nickname: string; mode: Mode }
  | {
      type: 'create'
      nickname: string
      name: string
      mode: Mode
      listed: boolean
      chat: boolean
    }
  | { type: 'join'; nickname: string; code: string }
  | { type: 'team'; team: Team }
  | { type: 'chat'; text: string }
  | { type: 'start' | 'leave' | 'rematch' }
