import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { MatchView, View } from '../shared/protocol'
import { useParty } from '../shared/useParty'
import App from '../client/App'
import { LeaveDialog } from '../client/Room'

vi.mock('../shared/useParty', () => ({ useParty: vi.fn() }))

const room: View = {
  selfId: 'p1', hostId: 'p1', listed: true,
  room: { code: 'ABCDEF', name: 'Friday Night', mode: 'families', count: 2, capacity: 10, playing: false, chat: true },
  players: [{ id: 'p1', name: 'Jo', team: 'gold', online: true }, { id: 'p2', name: 'Ash', team: 'blue', online: true }],
  messages: [], match: null,
}

const round: MatchView = {
  phase: 'turn', turnRevision: 1, round: 1, multiplier: 1, prompt: 'Name a snack.', board: [null, { label: 'Popcorn', points: 24 }],
  scores: { gold: 0, blue: 0 }, strikes: 0, bank: 24, deadline: null, activeId: 'p1', control: 'gold',
  canBuzz: false, canGuess: true, canChoose: false, canAdvance: false, message: 'Jo guesses.', winners: [], bonus: null,
}

function render(view: View | null, connected = true) {
  vi.mocked(useParty).mockReturnValue({
    connected, view, lobby: [], error: '', act: vi.fn(), clearError: vi.fn(),
    seatConflict: false, startAsNewPlayer: vi.fn(),
  })
  return renderToStaticMarkup(<App />)
}

describe('party screens', () => {
  it('offers the duplicate tab an explicit fresh seat while the original seat is occupied', () => {
    vi.mocked(useParty).mockReturnValueOnce({
      connected: false, view: null, lobby: [], error: '', act: vi.fn(), clearError: vi.fn(),
      seatConflict: 'retrying', startAsNewPlayer: vi.fn(),
    })
    const html = renderToStaticMarkup(<App />)
    expect(html).toContain('Start as a new player')
    expect(html).toContain('another tab')
  })

  it('offers a way to start playing from an empty public lobby', () => {
    const html = render(null)
    expect(html).toContain('Create a room')
    expect(html).toContain('Join with a code')
    expect(html).toContain('Play against computer')
    expect(html).toContain('No open rooms')
  })

  it('gives the host an invite code and start control', () => {
    const html = render(room)
    expect(html).toContain('ABCDEF')
    expect(html).toContain('Start game')
    expect(html).toContain('Friday Night')
  })

  it('disables the leave button when the room connection drops', () => {
    expect(render(room, false)).toMatch(/<button[^>]*disabled[^>]*>Leave room<\/button>/)
    expect(render(room, true)).not.toMatch(/<button[^>]*disabled[^>]*>Leave room<\/button>/)
  })

  it('keeps the leave confirmation synchronized with the room connection', () => {
    const renderDialog = (connected: boolean) => renderToStaticMarkup(
      <LeaveDialog connected={connected} solo={false} onStay={vi.fn()} onLeave={vi.fn()} />
    )
    const offline = renderDialog(false)
    expect(offline).toMatch(/<button[^>]*disabled[^>]*>Leave match<\/button>/)
    expect(offline).toContain('Reconnecting to the room')
    expect(offline).not.toMatch(/<button[^>]*disabled[^>]*>Stay and play<\/button>/)
    const online = renderDialog(true)
    expect(online).not.toMatch(/<button[^>]*disabled[^>]*>Leave match<\/button>/)
    expect(online).not.toContain('Reconnecting to the room')
  })

  it('displays a live board and an answer field only for an eligible player', () => {
    const html = render({ ...room, match: round })
    expect(html).toContain('Name a snack.')
    expect(html).toContain('Popcorn')
    expect(html).toContain('Your answer')
    expect(render({ ...room, match: { ...round, canGuess: false } })).not.toContain('Your answer')
  })

  it('shows occupied seats and keeps a disconnected player visible', () => {
    const players = room.players.map((player, index) => ({ ...player, online: false, departed: index === 1 }))
    const html = render({ ...room, room: { ...room.room, count: 1 }, players, match: round })
    expect(html).not.toContain('Ash')
    expect(html).toContain('Reconnecting')
    expect(html).toContain('1/10')
  })

  it('announces the last guess and the wait for the computer in one live status', () => {
    const solo = { ...room, room: { ...room.room, solo: true, mode: 'head-to-head' as const } }
    const done: MatchView = { ...round, phase: 'guess', canGuess: false, message: 'On the board!' }
    const html = render({ ...solo, match: done })
    const status = html.match(/<([^\s>]+)[^>]*role="status"[^>]*>(.*?)<\/\1>/s)?.[2]
    expect(status).toContain('On the board!')
    expect(status).toContain('Waiting for the computer')
    expect(render({ ...solo, match: { ...done, canGuess: true } })).not.toContain('Waiting for the computer')
    expect(render({ ...room, match: done })).not.toContain('Waiting for the computer')
  })

  it('keeps departed individuals out of the ranked final and side scoreboards', () => {
    const players = [room.players[0], { ...room.players[1], departed: true }]
    const html = render({ ...room, room: { ...room.room, mode: 'head-to-head' }, players,
      match: { ...round, phase: 'finished', scores: { p1: 10, p2: 120 }, winners: ['p1'] } })
    expect(html).toContain('Jo wins!')
    expect(html).not.toContain('Ash')
    expect(html).not.toContain('>120<')
  })

  it('offers to reopen an understaffed family room after the match', () => {
    const players = [room.players[0], { ...room.players[1], departed: true }]
    const match: MatchView = { ...round, phase: 'finished', winners: ['gold'] }
    const html = render({ ...room, players, match })
    expect(html).toContain('Reopen room')
    expect(html).not.toContain('Play again')
    expect(render({ ...room, match })).toContain('Play again')
  })

  it('reopens head-to-head with one remaining seat and reserves reconnecting seats', () => {
    const individual = { ...room, room: { ...room.room, mode: 'head-to-head' as const } }
    const match: MatchView = { ...round, phase: 'finished', winners: ['p1'] }
    const offline = { ...room.players[1], online: false }
    expect(render({ ...individual, players: [room.players[0], offline], match })).toContain('Play again')
    expect(render({ ...individual, players: [room.players[0], { ...offline, departed: true }], match })).toContain('Reopen room')
  })

  it.each(['head-to-head','families'] as const)('shows the computer opponent and game controls in solo %s', mode => {
    const players = [room.players[0], { ...room.players[1], name: 'Computer', computer: true }]
    const solo = { ...room, players, room: { ...room.room, mode, solo: true }, match: {
      ...round, activeId: players[1].id, canGuess: false,
      scores: mode === 'families' ? round.scores : { p1: 20, p2: 15 },
    } }
    const html = render(solo)
    expect(html).toContain('Computer opponent')
    expect(html).toContain('Computer is up')
    expect(html).toContain('Scoreboard')
    expect(html).not.toContain('Room code')
    expect(html).not.toContain('Copy invite link')
    expect(html).not.toContain('Room chat')
    expect(html).toContain('Leave room')
    expect(render({ ...solo, match: null })).not.toContain('Join Blue')
    expect(render({ ...solo, match: { ...solo.match, phase: 'finished' } })).toContain('Play again')
  })
})
