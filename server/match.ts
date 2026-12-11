import type {
  MatchAction,
  MatchView,
  Mode,
  Phase,
  Player,
  Team,
} from '../shared/protocol'
import { matchAnswer, type Question } from './questions'

const MAIN_ROUNDS = 3
const MAX_STRIKES = 3
const MAX_TIEBREAKERS = 3
const MAX_GUESS_LENGTH = 100
const BONUS_PROMPTS = 5
const BONUS_TARGET = 200
const INDIVIDUAL_MS = 60_000
const BUZZ_MS = 15_000
const TURN_MS = 20_000
const REVEAL_MS = 8_000
const BONUS_MS = [30_000, 35_000]
const unrankedComparison = new Intl.Collator('en', {
  sensitivity: 'base',
  ignorePunctuation: true,
})

interface Board {
  shown: Set<number>
  bank: number
  strikes: number
  message: string
}

interface BonusEntry {
  label: string
  answer: number
  points: number
}

function emptyBoard(): Board {
  return { shown: new Set(), bank: 0, strikes: 0, message: '' }
}

function opponent(team: Team): Team {
  return team === 'gold' ? 'blue' : 'gold'
}

function bonusCeiling(question: Question): number {
  return question.answers
    .slice(0, 2)
    .reduce((sum, answer) => sum + answer.points, 0)
}

function chooseBonus(cards: Question[]): Question[] {
  // Preserve the shuffled order when possible. Choose higher-value boards only if needed.
  let selection = cards.slice(0, BONUS_PROMPTS)
  const ceiling = (boards: Question[]) =>
    boards.reduce((sum, card) => sum + bonusCeiling(card), 0)
  if (ceiling(selection) < BONUS_TARGET) {
    selection = [...cards]
      .sort((a, b) => bonusCeiling(b) - bonusCeiling(a))
      .slice(0, BONUS_PROMPTS)
  }
  if (selection.length !== BONUS_PROMPTS || ceiling(selection) < BONUS_TARGET) {
    throw new Error(
      'The question pack needs five bonus boards with 200 attainable points.',
    )
  }
  return selection
}

/** The transport supplies a shuffled pack and clock. Only view() is sent to clients. */
export class Match {
  private readonly mainCards: Question[]
  private readonly bonusCards: Question[]
  private readonly extraCards: Question[]
  private readonly players: Player[]
  private readonly mode: Mode
  private readonly scores: Record<string, number>
  private readonly individual = new Map<string, Board>()
  private readonly bonusEntries: (BonusEntry | undefined)[][] = [[], []]
  private board: Board = emptyBoard()
  private activeCard: Question
  private phase: Phase = 'guess'
  private turnRevision = 0
  private round = 1
  private multiplier = 1
  private deadline: number | null = null
  private activeId: string | null = null
  private control: Team | null = null
  private message = ''
  private winners: string[] = []
  private representatives: Record<Team, string> = { gold: '', blue: '' }
  private firstBuzz: { team: Team; points: number } | null = null
  private overtimeIndex = 0
  private bonusPass = 0
  private bonusIndex = 0
  private bonusPlayers: string[] = []

  constructor(
    mode: Mode,
    players: Player[],
    questions: Question[],
    now: number,
  ) {
    if (
      players.length < 2 ||
      new Set(players.map((p) => p.id)).size !== players.length
    ) {
      throw new Error('A match needs at least two distinct players.')
    }
    if (
      mode === 'families' &&
      (!players.some((p) => p.team === 'gold') ||
        !players.some((p) => p.team === 'blue'))
    ) {
      throw new Error('Each family needs at least one player.')
    }
    // Data validation happens when loading the pack. Deal without replacement by stable ID.
    const cards = [...new Map(questions.map((q) => [q.id, q])).values()]
    this.mainCards = cards.slice(0, MAIN_ROUNDS)
    if (this.mainCards.length < MAIN_ROUNDS)
      throw new Error('Three different main boards are required.')
    const spare = cards.slice(MAIN_ROUNDS)
    this.bonusCards = mode === 'families' ? chooseBonus(spare) : []
    this.extraCards =
      mode === 'families'
        ? spare
            .filter((card) => !this.bonusCards.includes(card))
            .slice(0, MAX_TIEBREAKERS)
        : []
    if (mode === 'families' && !this.extraCards.length)
      throw new Error('A fresh tie-breaker board is required.')
    this.players = players
    this.mode = mode
    this.scores = Object.fromEntries(
      (mode === 'families' ? ['gold', 'blue'] : players.map((p) => p.id)).map(
        (id) => [id, 0],
      ),
    )
    this.activeCard = this.mainCards[0]
    this.openRound(now)
  }

  private familySeats(team: Team): Player[] {
    const teamSeats = this.players.filter((p) => p.team === team && !p.departed)
    const online = teamSeats.filter((p) => p.online)
    return online.length ? online : teamSeats
  }

  private player(id: string): Player {
    const player = this.players.find((p) => p.id === id)
    if (!player) throw new Error('This seat is not in the match.')
    return player
  }

  private timer(
    phase: Phase,
    now: number,
    duration: number,
    activeId: string | null = null,
  ) {
    this.phase = phase
    this.turnRevision++
    this.activeId = activeId
    this.deadline = now + duration
  }

  private openRound(now: number) {
    this.board = emptyBoard()
    this.control = null
    this.firstBuzz = null
    this.multiplier = this.round <= MAIN_ROUNDS ? this.round : 1
    this.activeCard =
      this.round <= MAIN_ROUNDS
        ? this.mainCards[this.round - 1]
        : this.extraCards[this.overtimeIndex]
    if (this.mode === 'head-to-head') {
      this.message = 'Find the ranked answers before the clock runs out.'
      for (const p of this.players) this.individual.set(p.id, emptyBoard())
      this.timer('guess', now, INDIVIDUAL_MS)
      return
    }
    for (const team of ['gold', 'blue'] as const) {
      const seats = this.familySeats(team)
      this.representatives[team] =
        seats[(this.round - 1 + this.overtimeIndex) % seats.length].id
    }
    this.message =
      this.round > MAIN_ROUNDS
        ? 'Sudden death! Buzz and give a ranked answer.'
        : 'Family representatives, buzz in!'
    this.timer('faceoff', now, BUZZ_MS)
  }

  private revealAnswer(board: Board, rank: number, score = true) {
    if (rank < 0 || board.shown.has(rank)) return false
    board.shown.add(rank)
    if (score)
      board.bank += this.activeCard.answers[rank].points * this.multiplier
    return true
  }

  private done(board: Board): boolean {
    return (
      board.strikes >= MAX_STRIKES ||
      board.shown.size === this.activeCard.answers.length
    )
  }

  private finishIndividuals(now: number) {
    for (const [id, board] of this.individual) this.scores[id] += board.bank
    this.message = 'The survey board is open. Round points have been added.'
    this.timer('reveal', now, REVEAL_MS)
  }

  private checkIndividualCompletion(now: number) {
    if (
      this.players.every(
        (p) => p.departed || this.done(this.individual.get(p.id)!),
      )
    ) {
      this.finishIndividuals(now)
    }
  }

  private individualGuess(id: string, text: string, now: number) {
    const board = this.individual.get(id)!
    if (this.done(board))
      throw new Error('Your board is complete for this round.')
    const rank = matchAnswer(this.activeCard, text)
    if (rank < 0) {
      board.strikes++
      board.message = 'Strike! That answer is off the board.'
    } else {
      board.message = this.revealAnswer(board, rank)
        ? 'On the board!'
        : 'You already found that answer.'
    }
    this.checkIndividualCompletion(now)
  }

  private award(team: Team | null, now: number) {
    if (team) {
      this.scores[team] += this.board.bank
      this.message = `The ${team} family takes ${this.board.bank} points.`
      if (this.round > MAIN_ROUNDS) this.winners = [team]
    } else {
      this.message = 'Neither family scored on this board.'
    }
    this.timer('reveal', now, REVEAL_MS)
  }

  private faceoffGuess(team: Team, rank: number, now: number) {
    const fresh = this.revealAnswer(this.board, rank)
    const points = fresh ? this.activeCard.answers[rank].points : 0
    if (this.round > MAIN_ROUNDS && fresh) {
      this.award(team, now)
      return
    }
    if (!this.firstBuzz && points < this.activeCard.answers[0].points) {
      this.firstBuzz = { team, points }
      const next = opponent(team)
      this.message = 'The other representative gets one answer.'
      this.timer('faceoff', now, BUZZ_MS, this.representatives[next])
      return
    }
    if (points === 0 && this.firstBuzz?.points === 0) {
      this.award(null, now)
      return
    }
    const winner =
      this.firstBuzz && this.firstBuzz.points >= points
        ? this.firstBuzz.team
        : team
    if (this.board.shown.size === this.activeCard.answers.length) {
      this.award(winner, now)
      return
    }
    this.control = winner
    this.message = `The ${winner} family leads the face-off. Play or pass?`
    this.timer('play-pass', now, TURN_MS, this.representatives[winner])
  }

  private nextTurn(team: Team, previous: string | null, now: number) {
    const seats = this.familySeats(team)
    const index = seats.findIndex((p) => p.id === previous)
    this.timer('turn', now, TURN_MS, seats[(index + 1) % seats.length].id)
  }

  private choose(play: boolean, now: number) {
    const faceoffWinner = this.control!
    this.control = play ? faceoffWinner : opponent(faceoffWinner)
    this.message = `The ${this.control} family plays.`
    this.nextTurn(this.control, play ? this.activeId : null, now)
  }

  private familyTurn(rank: number, now: number) {
    if (rank >= 0 && this.board.shown.has(rank)) {
      this.message = 'Already on the board. Try another answer.'
      return
    }
    if (rank < 0) {
      this.board.strikes++
      this.message = 'Strike!'
      if (this.board.strikes === MAX_STRIKES) {
        const challenger = opponent(this.control!)
        this.message = `Three strikes. The ${challenger} captain has one chance to steal.`
        this.timer('steal', now, TURN_MS, this.familySeats(challenger)[0].id)
        return
      }
    } else {
      this.revealAnswer(this.board, rank)
      this.message = 'On the board!'
      if (this.done(this.board)) {
        this.award(this.control, now)
        return
      }
    }
    this.nextTurn(this.control!, this.activeId, now)
  }

  private attemptSteal(rank: number, now: number) {
    // A successful steal takes the accumulated bank. Its own answer adds no extra points.
    const success = this.revealAnswer(this.board, rank, false)
    this.award(success ? opponent(this.control!) : this.control, now)
  }

  private finish(message: string) {
    this.phase = 'finished'
    this.message = message
    this.activeId = null
    this.deadline = null
  }

  private afterReveal(now: number) {
    if (this.round < MAIN_ROUNDS) {
      this.round++
      this.openRound(now)
      return
    }
    if (this.mode === 'head-to-head') {
      const contenders = this.players.filter((p) => !p.departed)
      const top = Math.max(...contenders.map((p) => this.scores[p.id]))
      this.winners = contenders
        .filter((p) => this.scores[p.id] === top)
        .map((p) => p.id)
      this.finish(
        this.winners.length > 1
          ? 'First place is shared!'
          : 'The match is complete!',
      )
      return
    }
    if (!this.winners.length && this.scores.gold !== this.scores.blue) {
      this.winners = [this.scores.gold > this.scores.blue ? 'gold' : 'blue']
    }
    if (this.winners.length) {
      this.startBonusPass(0, now)
      return
    }
    if (this.round > MAIN_ROUNDS) this.overtimeIndex++
    if (this.overtimeIndex === this.extraCards.length) {
      this.finish(
        'No family answered the tie-breakers. The match ends in a draw.',
      )
      this.winners = ['gold', 'blue']
      return
    }
    this.round = MAIN_ROUNDS + 1
    this.openRound(now)
  }

  private startBonusPass(pass: number, now: number) {
    const members = this.familySeats(this.winners[0] as Team)
    const contestant =
      members.find((p) => p.id !== this.bonusPlayers[0]) ?? members[0]
    this.bonusPlayers[pass] = contestant.id
    this.bonusPass = pass
    this.bonusIndex = 0
    this.message = `Bonus player ${pass + 1}, answer all five surveys!`
    this.timer('bonus', now, BONUS_MS[pass], this.bonusPlayers[pass])
  }

  private endBonusPass(now: number) {
    if (this.bonusPass === 0) {
      this.startBonusPass(1, now)
      return
    }
    this.message =
      this.bonusTotal() >= BONUS_TARGET
        ? 'Fast Money! The family reached 200 points!'
        : 'The bonus board is open.'
    this.timer('bonus-reveal', now, REVEAL_MS)
  }

  private bonusAnswer(text: string | null, now: number) {
    const question = this.bonusCards[this.bonusIndex]
    const rank = text === null ? -1 : matchAnswer(question, text)
    const first = this.bonusEntries[0][this.bonusIndex]
    const duplicate =
      rank >= 0
        ? first?.answer === rank
        : first?.label &&
          text &&
          unrankedComparison.compare(first.label, text) === 0
    if (this.bonusPass === 1 && duplicate) {
      this.message = 'Duplicate answer. Try another or skip.'
      return
    }
    this.bonusEntries[this.bonusPass][this.bonusIndex] = {
      answer: rank,
      label: question.answers[rank]?.label ?? text ?? '',
      points: question.answers[rank]?.points ?? 0,
    }
    this.message = 'Answer recorded.'
    if (this.bonusIndex === BONUS_PROMPTS - 1) this.endBonusPass(now)
    else this.bonusIndex++
  }

  private bonusTotal() {
    return this.bonusEntries
      .flat()
      .reduce((sum, entry) => sum + (entry?.points ?? 0), 0)
  }

  private timeout(now: number) {
    switch (this.phase) {
      case 'guess':
        this.finishIndividuals(now)
        break
      case 'faceoff':
        if (this.activeId)
          this.faceoffGuess(this.player(this.activeId).team, -1, now)
        else this.award(null, now)
        break
      case 'play-pass':
        this.choose(true, now)
        break
      case 'turn':
        this.familyTurn(-1, now)
        break
      case 'steal':
        this.attemptSteal(-1, now)
        break
      case 'reveal':
        this.afterReveal(now)
        break
      case 'bonus':
        this.endBonusPass(now)
        break
      case 'bonus-reveal':
        this.finish(this.message)
        break
    }
  }

  tick(now: number) {
    // Advance from scheduled times so delayed callbacks cannot extend a player's clock.
    while (this.deadline !== null && now >= this.deadline)
      this.timeout(this.deadline)
  }

  /** Current survey for the server's simulated contestant. Player views reveal only earned slots. */
  questionForComputer(): Readonly<Question> {
    return this.phase === 'bonus'
      ? this.bonusCards[this.bonusIndex]
      : this.activeCard
  }

  /** Release a seat after leave or reconnect expiry. A temporary disconnect still reserves its turn. */
  depart(id: string, now: number) {
    const player = this.player(id)
    if (player.departed) return
    this.tick(now)
    player.departed = true
    player.online = false
    if (this.phase === 'finished') return
    if (this.mode === 'head-to-head') {
      if (this.phase === 'guess') this.checkIndividualCompletion(now)
      return
    }
    // The opposing family has no further role once the winners start Fast Money.
    if (this.bonusPlayers.length && !this.winners.includes(player.team)) return

    const members = this.familySeats(player.team)
    if (!members.length) {
      if (!this.winners.length) this.winners = [opponent(player.team)]
      this.finish('One family has left the match.')
      return
    }
    const oldIndex = this.players.indexOf(player)
    const next =
      members.find((member) => this.players.indexOf(member) > oldIndex) ??
      members[0]
    if (this.representatives[player.team] === id)
      this.representatives[player.team] = next.id
    if (this.phase === 'bonus') {
      for (let pass = this.bonusPass; pass < this.bonusPlayers.length; pass++) {
        if (this.bonusPlayers[pass] === id) {
          const other = this.bonusPlayers[1 - pass]
          this.bonusPlayers[pass] = (
            members.find((member) => member.id !== other) ?? members[0]
          ).id
        }
      }
    }
    if (this.activeId === id) {
      const nextId =
        this.phase === 'bonus'
          ? this.bonusPlayers[this.bonusPass]
          : this.phase === 'steal'
            ? members[0].id
            : next.id
      this.activeId = nextId
      this.message = `${this.player(nextId).name} takes over this turn.`
    }
  }

  act(id: string, action: MatchAction, now: number) {
    if (this.deadline !== null && now >= this.deadline) {
      this.tick(now)
      throw new Error('Time expired. Use the controls for the new turn.')
    }
    const player = this.player(id)
    if (!player.online) throw new Error('Reconnect to use this seat.')
    if (
      action.type === 'advance' &&
      (this.phase === 'reveal' || this.phase === 'bonus-reveal')
    ) {
      this.timeout(now)
      return
    }
    if (
      action.type === 'buzz' &&
      this.phase === 'faceoff' &&
      !this.activeId &&
      this.representatives[player.team] === id
    ) {
      this.message = `${player.name} buzzed first. Give an answer!`
      this.timer('faceoff', now, BUZZ_MS, id)
      return
    }
    if (action.type === 'guess') {
      if (
        typeof action.text !== 'string' ||
        !action.text.trim() ||
        action.text.length > MAX_GUESS_LENGTH
      ) {
        throw new Error(`Enter an answer of 1–${MAX_GUESS_LENGTH} characters.`)
      }
      if (this.phase === 'guess')
        return this.individualGuess(id, action.text, now)
      if (this.activeId === id) {
        if (this.phase === 'bonus')
          return this.bonusAnswer(action.text.trim(), now)
        const rank = matchAnswer(this.activeCard, action.text)
        if (this.phase === 'faceoff')
          return this.faceoffGuess(player.team, rank, now)
        if (this.phase === 'turn') return this.familyTurn(rank, now)
        if (this.phase === 'steal') return this.attemptSteal(rank, now)
      }
    }
    if (
      action.type === 'choice' &&
      this.phase === 'play-pass' &&
      this.activeId === id &&
      typeof action.play === 'boolean'
    ) {
      return this.choose(action.play, now)
    }
    if (
      action.type === 'skip' &&
      this.phase === 'bonus' &&
      this.activeId === id
    )
      return this.bonusAnswer(null, now)
    throw new Error('That action is unavailable for your seat right now.')
  }

  view(id: string, now: number): MatchView {
    this.tick(now)
    const player = this.player(id)
    const board =
      this.mode === 'head-to-head' ? this.individual.get(id)! : this.board
    const isBonus =
      this.phase === 'bonus' ||
      this.phase === 'bonus-reveal' ||
      this.bonusPlayers.length > 0
    const bonusRevealed = isBonus && this.phase !== 'bonus'
    const showAll = this.phase === 'reveal' || this.phase === 'finished'
    const active = this.activeId === id && player.online
    return {
      phase: this.phase,
      turnRevision: this.turnRevision,
      round: this.round,
      multiplier: this.multiplier,
      prompt: isBonus
        ? this.bonusCards[this.bonusIndex].prompt
        : this.activeCard.prompt,
      board: isBonus
        ? []
        : this.activeCard.answers.map((a, i) =>
            showAll || board.shown.has(i)
              ? { label: a.label, points: a.points }
              : null,
          ),
      scores: { ...this.scores },
      strikes: isBonus ? 0 : board.strikes,
      bank: isBonus ? 0 : board.bank,
      deadline: this.deadline,
      activeId: this.activeId,
      control: this.control,
      canBuzz:
        player.online &&
        this.phase === 'faceoff' &&
        !this.activeId &&
        this.representatives[player.team] === id,
      canGuess:
        player.online &&
        (this.phase === 'guess'
          ? !this.done(board)
          : active &&
            ['bonus', 'faceoff', 'turn', 'steal'].includes(this.phase)),
      canChoose: active && this.phase === 'play-pass',
      canAdvance:
        player.online &&
        (this.phase === 'reveal' || this.phase === 'bonus-reveal'),
      message: (this.phase === 'guess' && board.message) || this.message,
      winners: [...this.winners],
      bonus: isBonus
        ? {
            pass: this.bonusPass + 1,
            index: this.bonusIndex,
            total: bonusRevealed ? this.bonusTotal() : 0,
            rows: bonusRevealed
              ? this.bonusCards.map((q, i) => {
                  const first = this.bonusEntries[0][i],
                    second = this.bonusEntries[1][i]
                  return {
                    prompt: q.prompt,
                    first: first?.label || '—',
                    second: second?.label || '—',
                    points: (first?.points ?? 0) + (second?.points ?? 0),
                  }
                })
              : [],
          }
        : null,
    }
  }
}
