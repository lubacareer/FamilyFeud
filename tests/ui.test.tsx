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

  it('distinguishes a departed contestant from a disconnected player and shows occupied seats', () => {
    const players = room.players.map((player, index) => ({ ...player, online: false, departed: index === 1 }))
    const html = render({ ...room, room: { ...room.room, count: 1 }, players, match: round })
    expect(html).toContain('Left match')
    expect(html).toContain('Reconnecting')
    expect(html).toContain('1/10')
  })
})
