import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { MatchView, View } from '../shared/protocol'
import { useParty } from '../shared/useParty'
import App from '../client/App'

vi.mock('../shared/useParty', () => ({ useParty: vi.fn() }))

const room: View = {
  selfId: 'p1', hostId: 'p1', listed: true,
  room: { code: 'ABCDEF', name: 'Friday Night', mode: 'families', count: 2, capacity: 10, playing: false, chat: true },
  players: [{ id: 'p1', name: 'Jo', team: 'gold', online: true }, { id: 'p2', name: 'Ash', team: 'blue', online: true }],
  messages: [], match: null,
}

const round: MatchView = {
  phase: 'turn', round: 1, multiplier: 1, prompt: 'Name a snack.', board: [null, { label: 'Popcorn', points: 24 }],
  scores: { gold: 0, blue: 0 }, strikes: 0, bank: 24, deadline: null, activeId: 'p1', control: 'gold',
  canBuzz: false, canGuess: true, canChoose: false, canAdvance: false, message: 'Jo guesses.', winners: [], bonus: null,
}

function render(view: View | null) {
  vi.mocked(useParty).mockReturnValue({ connected: true, view, lobby: [], error: '', act: vi.fn(), clearError: vi.fn() })
  return renderToStaticMarkup(<App />)
}

describe('party screens', () => {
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

  it('keeps departed individuals out of the ranked final and side scoreboards', () => {
    const players = [room.players[0], { ...room.players[1], departed: true }]
    const html = render({ ...room, room: { ...room.room, mode: 'head-to-head' }, players,
      match: { ...round, phase: 'finished', scores: { p1: 10, p2: 120 }, winners: ['p1'] } })
    expect(html).toContain('Jo wins!')
    expect(html).not.toContain('Ash')
    expect(html).not.toContain('>120<')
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
