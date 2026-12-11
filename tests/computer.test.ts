import { describe, expect, it } from 'vitest'
import { ComputerOpponent } from '../server/computer'
import { Match } from '../server/match'
import type { Question } from '../server/questions'
import type { MatchAction, Player } from '../shared/protocol'

const duel: Player[] = [
  { id: 'human', name: 'Sam', team: 'gold', online: true },
  { id: 'cpu', name: 'Computer', team: 'blue', online: true },
]
const cards: Question[] = Array.from({ length: 12 }, (_, n) => ({
  id: 'card-' + n,
  prompt: 'Question ' + n,
  answers: ['Water', 'Fire', 'Earth', 'Wind'].map((label, i) => ({
    label,
    points: [40, 30, 20, 10][i],
    aliases: [],
  })),
}))

function perform(bot: ComputerOpponent, match: Match, now = 0) {
  const action = bot.decide(match, 'cpu', now)
  if (!action) throw new Error('Expected a computer action.')
  match.act('cpu', action, now)
  return action
}

describe('computer opponent', () => {
  it('plays its own private board, can miss, and waits after three strikes', () => {
    const match = new Match('head-to-head', duel, cards, 0)
    match.act('human', { type: 'guess', text: 'Water' }, 0)
    expect(perform(new ComputerOpponent(() => 0), match)).toEqual({
      type: 'guess',
      text: 'Water',
    })
    const bot = new ComputerOpponent(() => 0.99)
    const attempts = Array.from(
      { length: 3 },
      () => perform(bot, match) as Extract<MatchAction, { type: 'guess' }>,
    )
    expect(new Set(attempts.map((a) => a.text)).size).toBe(3)
    expect(match.view('cpu', 0)).toMatchObject({ strikes: 3, canGuess: false })
    expect(match.view('human', 0).strikes).toBe(0)
    expect(bot.decide(match, 'cpu', 0)).toBeNull()
  })

  it('can choose a lower ranked answer and avoids previously revealed slots', () => {
    const rolls = [0, 0.94]
    const bot = new ComputerOpponent(() => rolls.shift() ?? 0)
    const match = new Match('head-to-head', duel, cards, 0)
    expect(perform(bot, match)).toEqual({ type: 'guess', text: 'Wind' })
    expect(perform(bot, match)).toEqual({ type: 'guess', text: 'Water' })
    expect(perform(bot, match)).toEqual({ type: 'guess', text: 'Fire' })
    expect(match.view('human', 0).board).toEqual([null, null, null, null])
  })

  it('buzzes, takes control, chooses play or pass, and can attempt a steal', () => {
    const bot = new ComputerOpponent(() => 0)
    const match = new Match('families', duel, cards, 0)
    expect(perform(bot, match)).toEqual({ type: 'buzz' })
    expect(perform(bot, match)).toEqual({ type: 'guess', text: 'Water' })
    expect(bot.decide(match, 'cpu', 0)).toEqual({ type: 'choice', play: true })
    expect(perform(new ComputerOpponent(() => 0.99), match)).toEqual({
      type: 'choice',
      play: false,
    })
    expect(bot.decide(match, 'cpu', 0)).toBeNull()
    for (let n = 0; n < 3; n++)
      match.act('human', { type: 'guess', text: 'no such answer' }, 0)
    expect(match.view('cpu', 0).phase).toBe('steal')
    expect(perform(bot, match)).toEqual({ type: 'guess', text: 'Fire' })
    expect(match.view('cpu', 0)).toMatchObject({
      phase: 'reveal',
      scores: { blue: 40 },
    })
    expect(bot.decide(match, 'cpu', 0)).toBeNull()
  })

  it('reacts after a variable delay and lets expired clocks and reveals resolve on the server', () => {
    const match = new Match('families', duel, cards, 100)
    const fast = new ComputerOpponent(() => 0),
      slow = new ComputerOpponent(() => 0.99999)
    expect(fast.delay(match.view('cpu', 100))).toBe(1500)
    expect(slow.delay(match.view('cpu', 100))).toBeGreaterThan(3400)
    expect(slow.delay(match.view('cpu', 100))).toBeLessThanOrEqual(3500)
    perform(fast, match, 500)
    expect(fast.delay(match.view('cpu', 500))).toBe(1000)
    expect(slow.delay(match.view('cpu', 500))).toBeLessThanOrEqual(2500)
    expect(fast.decide(match, 'cpu', 15_500)).toBeNull()
    expect(match.view('human', 15_500).canGuess).toBe(true)
  })

  it('retries a bonus duplicate without reading the first human answer, and can skip an unknown prompt', () => {
    const players: Player[] = [
      duel[0],
      { ...duel[1], team: 'gold' },
      { id: 'guest', name: 'Lee', team: 'blue', online: true },
    ]
    const match = new Match('families', players, cards, 0)
    for (let round = 0; round < 3; round++) {
      const rep = players.find(
        (p) => p.team === 'gold' && match.view(p.id, 0).canBuzz,
      )!
      match.act(rep.id, { type: 'buzz' }, 0)
      match.act(rep.id, { type: 'guess', text: 'Water' }, 0)
      match.act(rep.id, { type: 'choice', play: true }, 0)
      for (const { label } of cards[round].answers.slice(1)) {
        match.act(
          match.view(rep.id, 0).activeId!,
          { type: 'guess', text: label },
          0,
        )
      }
      match.act(rep.id, { type: 'advance' }, 0)
    }
    const bot = new ComputerOpponent(() => 0)
    expect(bot.decide(match, 'cpu', 0)).toBeNull()
    for (let i = 0; i < 5; i++)
      match.act('human', { type: 'guess', text: 'Water' }, 0)
    const secondView = match.view('cpu', 0)
    expect(secondView.bonus?.rows).toEqual([])
    expect(bot.delay(secondView)).toBe(1000)
    expect(
      new ComputerOpponent(() => 0.99999).delay(secondView),
    ).toBeLessThanOrEqual(2000)
    expect(perform(bot, match)).toEqual({ type: 'guess', text: 'Water' })
    expect(match.view('cpu', 0).bonus?.index).toBe(0)
    expect(perform(bot, match)).toEqual({ type: 'guess', text: 'Fire' })
    expect(match.view('cpu', 0).bonus?.index).toBe(1)
    const unsure = new ComputerOpponent(() => 0.99)
    expect(perform(unsure, match)).toEqual({ type: 'skip' })
    match.tick(35_000)
    expect(unsure.decide(match, 'cpu', 35_000)).toBeNull()
  })
})
