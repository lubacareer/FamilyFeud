import { describe, expect, it } from 'vitest'
import { Match } from '../server/match'
import { loadQuestions, type Question } from '../server/questions'
import type { Player } from '../shared/protocol'
import { turnKey } from '../shared/protocol'

const seats: Player[] = [
  { id: 'g1', team: 'gold', name: 'Gold 1', online: true },
  { id: 'b1', team: 'blue', name: 'Blue 1', online: true },
  { id: 'g2', team: 'gold', name: 'Gold 2', online: true },
  { id: 'b2', team: 'blue', name: 'Blue 2', online: true },
]
const cards: Question[] = Array.from({ length: 14 }, (_, i) => ({
  id: String(i),
  prompt: `Prompt ${i}`,
  answers: [40, 30, 20, 10].map((points, j) => ({
    label: `Answer ${j}`,
    aliases: [],
    points,
  })),
}))

function finishGoldRound(match: Match, time = 0) {
  const rep = seats.find(
    (p) => p.team === 'gold' && match.view(p.id, time).canBuzz,
  )!
  match.act(rep.id, { type: 'buzz' }, time)
  match.act(rep.id, { type: 'guess', text: 'Answer 0' }, time)
  match.act(rep.id, { type: 'choice', play: true }, time)
  for (let i = 1; i < 4; i++) {
    const active = match.view(rep.id, time).activeId!
    match.act(active, { type: 'guess', text: `Answer ${i}` }, time)
  }
}

function reachBonus(match: Match) {
  for (let round = 0; round < 3; round++) {
    finishGoldRound(match)
    match.act('g1', { type: 'advance' }, 0)
  }
}

describe('individual match', () => {
  it('releases a departed seat immediately, preserves scored answers and ranks the remaining players', () => {
    const local = seats.slice(0, 3).map((p) => ({ ...p }))
    const game = new Match('head-to-head', local, cards, 0)
    game.act('g1', { type: 'guess', text: 'Answer 0' }, 0)
    for (let round = 0; round < 3; round++) {
      for (const id of ['b1', 'g2']) {
        for (let i = 0; i < 3; i++)
          game.act(id, { type: 'guess', text: 'unknown' }, 0)
      }
      if (round === 0) {
        expect(game.view('b1', 0).phase).toBe('guess')
        game.depart('g1', 0)
      }
      expect(game.view('b1', 0)).toMatchObject({
        phase: 'reveal',
        scores: { g1: 40 },
      })
      game.act('b1', { type: 'advance' }, 0)
    }
    expect(game.view('b1', 0)).toMatchObject({
      phase: 'finished',
      winners: ['b1', 'g2'],
    })
  })
  it('keeps boards and guesses private, scores ranked answers once, and shares first place', () => {
    const game = new Match('head-to-head', seats.slice(0, 2), cards, 0)
    for (let n = 1; n <= 3; n++) {
      game.act('g1', { type: 'guess', text: 'Answer 0' }, 0)
      expect(game.view('b1', 0).board.every((x) => x === null)).toBe(true)
      expect(game.view('g1', 0).board[0]).toEqual({
        label: 'Answer 0',
        points: 40,
      })
      game.act('g1', { type: 'guess', text: 'Answer 0' }, 0)
      expect(game.view('g1', 0).strikes).toBe(0)
      for (let i = 0; i < 3; i++)
        game.act('g1', { type: 'guess', text: 'wrong' }, 0)
      expect(game.view('g1', 0).canGuess).toBe(false)
      expect(game.view('b1', 0).canGuess).toBe(true)
      game.act('b1', { type: 'guess', text: 'Answer 0' }, 0)
      for (let i = 0; i < 3; i++)
        game.act('b1', { type: 'guess', text: 'wrong' }, 0)
      expect(game.view('b1', 0).phase).toBe('reveal')
      expect(game.view('b1', 0).scores.g1).toBe((40 * n * (n + 1)) / 2)
      game.act('b1', { type: 'advance' }, 0)
    }
    expect(game.view('g1', 0)).toMatchObject({
      phase: 'finished',
      winners: ['g1', 'b1'],
    })
  })

  it('ends precisely at the shared deadline and automatically advances reveals', () => {
    const game = new Match('head-to-head', seats, cards, 100)
    expect(game.view('g1', 100).deadline).toBe(60_100)
    expect(() =>
      game.act('g1', { type: 'guess', text: 'Answer 0' }, 60_100),
    ).toThrow()
    expect(game.view('g1', 60_100)).toMatchObject({
      phase: 'reveal',
      canGuess: false,
    })
    game.tick(68_100)
    expect(game.view('g1', 68_100)).toMatchObject({
      round: 2,
      multiplier: 2,
      deadline: 128_100,
    })
  })
})

describe('family match', () => {
  it('counts both spellings of the dog trick once on private boards and in Fast Money', () => {
    const dogTricks = loadQuestions().find(question => question.id === 'dev-scraped_q9303')!
    const individual = new Match('head-to-head', seats.slice(0, 2), [dogTricks, ...cards], 0)
    for (const text of ['rollover', 'roll over']) individual.act('g1', { type: 'guess', text }, 0)
    expect(individual.view('g1', 0).bank).toBe(15)
    expect(individual.view('g1', 0).board.filter(Boolean)).toHaveLength(1)

    const family = new Match('families', seats, [...cards.slice(0, 3), dogTricks, ...cards.slice(3)], 0)
    reachBonus(family)
    expect(family.view('g1', 0).prompt).toBe(dogTricks.prompt)
    family.act('g1', { type: 'guess', text: 'rollover' }, 0)
    for (let i = 0; i < 4; i++) family.act('g1', { type: 'skip' }, 0)
    family.act('g2', { type: 'guess', text: 'roll over' }, 0)
    expect(family.view('g2', 0)).toMatchObject({ bonus: { pass: 2, index: 0 } })
    for (let i = 0; i < 5; i++) family.act('g2', { type: 'skip' }, 0)
    expect(family.view('g2', 0)).toMatchObject({ phase: 'bonus-reveal', bonus: { total: 15 } })
  })

  it('issues different turn keys for consecutive single-player turns in the same millisecond', () => {
    const game = new Match('families', seats.slice(0, 2), cards, 0)
    game.act('g1', { type: 'buzz' }, 0)
    game.act('g1', { type: 'guess', text: 'Answer 0' }, 0)
    game.act('g1', { type: 'choice', play: true }, 0)
    const before = game.view('g1', 0)
    game.act('g1', { type: 'guess', text: 'Answer 1' }, 0)
    const after = game.view('g1', 0)
    expect(after).toMatchObject({
      phase: before.phase,
      activeId: before.activeId,
      deadline: before.deadline,
    })
    expect(turnKey(after)).not.toBe(turnKey(before))
    expect(turnKey(game.view('b1', 0))).toBe(turnKey(after))
  })

  it('picks a second bonus player who reconnects before that pass starts', () => {
    const roster = seats.map((p) => ({ ...p }))
    roster.find((p) => p.id === 'g2')!.online = false
    const game = new Match('families', roster, cards, 0)
    reachBonus(game)
    roster.find((p) => p.id === 'g2')!.online = true
    for (let i = 0; i < 5; i++) game.act('g1', { type: 'skip' }, 100)
    expect(game.view('g2', 100)).toMatchObject({
      canGuess: true,
      activeId: 'g2',
      deadline: 35_100,
      bonus: { pass: 2 },
    })
  })

  it.each(['bonus', 'bonus-reveal'] as const)(
    'keeps winning-family results when the last opposing seat leaves during %s',
    (phase) => {
      const game = new Match(
        'families',
        seats.slice(0, 2).map((p) => ({ ...p })),
        cards,
        0,
      )
      reachBonus(game)
      const now = phase === 'bonus' ? 0 : 65_000
      const before = game.view('g1', now)
      expect(before.phase).toBe(phase)
      game.depart('b1', now)
      expect(game.view('g1', now)).toEqual(before)
      game.tick(73_000)
      expect(game.view('g1', 73_000)).toMatchObject({
        phase: 'finished',
        winners: ['gold'],
      })
    },
  )
  it('hands an active or reserved role to a teammate when a seat permanently leaves', () => {
    const game = new Match(
      'families',
      seats.map((p) => ({ ...p })),
      cards,
      0,
    )
    game.act('g1', { type: 'buzz' }, 0)
    game.depart('g1', 100)
    expect(game.view('g2', 100)).toMatchObject({
      canGuess: true,
      deadline: 15_000,
    })
    game.act('g2', { type: 'guess', text: 'Answer 0' }, 100)
    game.act('g2', { type: 'choice', play: false }, 100)
    expect(game.view('b1', 100).canGuess).toBe(true)
    game.depart('b1', 200)
    expect(game.view('b2', 200)).toMatchObject({
      canGuess: true,
      deadline: 20_100,
      strikes: 0,
    })
  })

  it('lets the remaining teammate finish an interrupted bonus under the original clock', () => {
    const game = new Match(
      'families',
      seats.map((p) => ({ ...p })),
      cards,
      0,
    )
    reachBonus(game)
    game.act('g1', { type: 'guess', text: 'Answer 0' }, 0)
    game.depart('g1', 1)
    expect(game.view('g2', 1)).toMatchObject({
      canGuess: true,
      deadline: 30_000,
      bonus: { pass: 1, index: 1 },
    })
    game.tick(30_000)
    expect(game.view('g2', 30_000)).toMatchObject({
      canGuess: true,
      deadline: 65_000,
      bonus: { pass: 2, index: 0 },
    })
  })
  it('gives a tied top answer immediate control and gives equal lower values to the first buzzer', () => {
    const ties = cards.map((q) => ({
      ...q,
      answers: q.answers.map((a, i) => ({ ...a, points: [34, 34, 16, 16][i] })),
    }))
    const top = new Match('families', seats, ties, 0)
    top.act('g1', { type: 'buzz' }, 0)
    top.act('g1', { type: 'guess', text: 'Answer 1' }, 0)
    expect(top.view('g1', 0)).toMatchObject({
      phase: 'play-pass',
      canChoose: true,
    })

    const lower = new Match('families', seats, ties, 0)
    lower.act('b1', { type: 'buzz' }, 0)
    lower.act('b1', { type: 'guess', text: 'Answer 3' }, 0)
    lower.act('g1', { type: 'guess', text: 'Answer 2' }, 0)
    expect(lower.view('b1', 0)).toMatchObject({
      phase: 'play-pass',
      canChoose: true,
    })
  })

  it('rejects a delayed guess on the deadline, including a sole player rotating to their own next turn', () => {
    const game = new Match('families', seats.slice(0, 2), cards, 0)
    game.act('g1', { type: 'buzz' }, 0)
    expect(() => game.act('b1', { type: 'buzz' }, 0)).toThrow()
    game.act('g1', { type: 'guess', text: 'Answer 0' }, 0)
    game.act('g1', { type: 'choice', play: true }, 0)
    expect(() =>
      game.act('g1', { type: 'guess', text: 'Answer 1' }, 20_000),
    ).toThrow()
    expect(game.view('g1', 20_000)).toMatchObject({
      strikes: 1,
      phase: 'turn',
      bank: 40,
    })
  })

  it('closes a completely unattended family match after at most three fresh tie-breakers', () => {
    const game = new Match('families', seats, cards, 0)
    game.tick(6 * (15_000 + 8_000))
    expect(game.view('g1', 138_000)).toMatchObject({
      phase: 'finished',
      winners: ['gold', 'blue'],
    })
  })

  it('adjudicates competing face-off ranks, play/pass, rotating turns, and one captain steal', () => {
    const game = new Match('families', seats, cards, 0)
    expect(() => game.act('g2', { type: 'buzz' }, 0)).toThrow()
    game.act('g1', { type: 'buzz' }, 0)
    expect(() => game.act('b1', { type: 'buzz' }, 0)).toThrow()
    game.act('g1', { type: 'guess', text: 'Answer 2' }, 0)
    game.act('b1', { type: 'guess', text: 'Answer 0' }, 0)
    expect(game.view('b1', 0).canChoose).toBe(true)
    game.act('b1', { type: 'choice', play: false }, 0)
    const initial = game.view('b1', 0)
    expect(initial.control).toBe('gold')
    game.act(initial.activeId!, { type: 'guess', text: 'wrong' }, 0)
    expect(game.view('b1', 0).activeId).not.toBe(initial.activeId)
    for (let i = 0; i < 2; i++)
      game.act(
        game.view('b1', 0).activeId!,
        { type: 'guess', text: 'wrong' },
        0,
      )
    expect(game.view('b1', 0)).toMatchObject({
      phase: 'steal',
      activeId: 'b1',
      strikes: 3,
    })
    expect(() =>
      game.act('b2', { type: 'guess', text: 'Answer 1' }, 0),
    ).toThrow()
    game.act('b1', { type: 'guess', text: 'Answer 1' }, 0)
    expect(game.view('b1', 0)).toMatchObject({
      phase: 'reveal',
      scores: { blue: 60, gold: 0 },
    })
  })

  it('handles expired buzz and controls using server time with no client events', () => {
    const game = new Match('families', seats, cards, 0)
    game.act('g1', { type: 'buzz' }, 0)
    game.tick(15_000)
    expect(game.view('b1', 15_000).canGuess).toBe(true)
    game.act('b1', { type: 'guess', text: 'Answer 0' }, 15_000)
    game.tick(35_000)
    expect(game.view('b1', 35_000)).toMatchObject({
      phase: 'turn',
      control: 'blue',
    })
    game.tick(95_000)
    expect(game.view('g1', 95_000)).toMatchObject({
      phase: 'steal',
      strikes: 3,
    })
    game.tick(115_000)
    expect(game.view('g1', 115_000)).toMatchObject({
      phase: 'reveal',
      scores: { blue: 40 },
    })
  })

  it('breaks a three-round tie on a fresh sudden-death board', () => {
    const game = new Match('families', seats, cards, 0)
    let time = 0
    for (let n = 1; n <= 3; n++) {
      time = game.view('g1', time).deadline!
      game.tick(time)
      expect(game.view('g1', time).phase).toBe('reveal')
      game.act('g1', { type: 'advance' }, time)
    }
    const overtime = game.view('b1', time)
    expect(overtime).toMatchObject({ phase: 'faceoff', round: 4 })
    const rep = seats.find(
      (p) => p.team === 'blue' && game.view(p.id, time).canBuzz,
    )!
    game.act(rep.id, { type: 'buzz' }, time)
    game.act(rep.id, { type: 'guess', text: 'Answer 0' }, time)
    game.act('g1', { type: 'advance' }, time)
    expect(game.view(rep.id, time)).toMatchObject({
      phase: 'bonus',
      winners: ['blue'],
    })
    expect(game.view(rep.id, time).prompt).not.toBe(overtime.prompt)
  })

  it('repeats the same five fresh prompts under separate clocks, hides first-pass answers and scores distinct replies', () => {
    const game = new Match('families', seats, cards, 0)
    reachBonus(game)
    expect(game.view('g1', 0)).toMatchObject({
      phase: 'bonus',
      deadline: 30_000,
      activeId: 'g1',
      scores: { gold: 600 },
    })
    const prompts: string[] = []
    for (let n = 0; n < 5; n++) {
      prompts.push(game.view('g1', 0).prompt)
      game.act('g1', { type: 'guess', text: 'Answer 0' }, 1)
    }
    expect(
      new Set([...prompts, ...cards.slice(0, 3).map((q) => q.prompt)]).size,
    ).toBe(8)
    expect(game.view('g2', 1)).toMatchObject({
      deadline: 35_001,
      activeId: 'g2',
      bonus: { pass: 2, index: 0 },
    })
    expect(JSON.stringify(game.view('g2', 1))).not.toContain('Answer 0')
    game.act('g2', { type: 'guess', text: 'Answer 0' }, 2)
    expect(game.view('g2', 2).bonus!.index).toBe(0)
    for (let n = 0; n < 5; n++) {
      expect(game.view('g2', 2).prompt).toBe(prompts[n])
      game.act('g2', { type: 'guess', text: 'Answer 1' }, 2)
    }
    expect(game.view('b1', 2)).toMatchObject({
      phase: 'bonus-reveal',
      bonus: { total: 350 },
    })
    expect(game.view('b1', 2).bonus!.rows).toHaveLength(5)
    game.act('b1', { type: 'advance' }, 2)
    expect(game.view('b1', 2)).toMatchObject({
      phase: 'finished',
      winners: ['gold'],
    })
  })

  it('can skip bonus entries, expire unused prompts and let a sole family member play twice', () => {
    const game = new Match('families', seats.slice(0, 2), cards, 0)
    reachBonus(game)
    game.act('g1', { type: 'skip' }, 1)
    expect(game.view('g1', 1).bonus!.index).toBe(1)
    game.tick(30_000)
    expect(game.view('g1', 30_000)).toMatchObject({
      phase: 'bonus',
      activeId: 'g1',
      deadline: 65_000,
    })
    game.tick(65_000)
    expect(game.view('g1', 65_000)).toMatchObject({
      phase: 'bonus-reveal',
      bonus: { total: 0 },
    })
  })

  it('rejects repeated unranked answers as well as repeated scored answers in the second pass', () => {
    const game = new Match('families', seats, cards, 0)
    reachBonus(game)
    game.act('g1', { type: 'guess', text: 'Unlisted response!' }, 0)
    game.tick(30_000)
    game.act('g2', { type: 'guess', text: 'unlisted response' }, 30_000)
    expect(game.view('g2', 30_000).bonus!.index).toBe(0)
    game.act('g2', { type: 'guess', text: 'Different response' }, 30_001)
    expect(game.view('g2', 30_001).bonus!.index).toBe(1)
  })

  it('picks an attainable bonus when the first five available prompts together fall short of 200', () => {
    const mixed = cards.map((q, i) =>
      i >= 3 && i < 8
        ? {
            ...q,
            answers: q.answers.map((a) => ({ ...a, points: 1 })),
          }
        : q,
    )
    const game = new Match('families', seats, mixed, 0)
    reachBonus(game)
    for (let i = 0; i < 5; i++)
      game.act('g1', { type: 'guess', text: 'Answer 0' }, 0)
    for (let i = 0; i < 5; i++)
      game.act('g2', { type: 'guess', text: 'Answer 1' }, 0)
    expect(game.view('g1', 0).bonus!.total).toBeGreaterThanOrEqual(200)
  })
})
