import type { MatchAction, MatchView } from '../shared/protocol'
import type { Match } from './match'
import { matchAnswer, type Answer, type Question } from './questions'

const REACTION = {
  buzz: { min: 1500, max: 3500 },
  normal: { min: 1000, max: 2500 },
  bonus: { min: 1000, max: 2000 },
}
const CHANCE_TO_PLAY = 0.75
const BONUS_RECALL = 0.7
const BASE_RECALL = 0.42
const FULL_BOARD_ADVANTAGE = 0.3
const BLANKS = [
  'Not sure',
  'No idea',
  'Nothing comes to mind',
  'I can’t remember',
  'I’m drawing a blank',
]

/** One policy instance per match. Its memory contains only the computer's own attempted guesses. */
export class ComputerOpponent {
  private readonly attempts = new Map<string, Set<string>>()

  constructor(private readonly random: () => number = Math.random) {}

  delay(view: MatchView): number {
    const window = view.canBuzz
      ? REACTION.buzz
      : view.phase === 'bonus'
        ? REACTION.bonus
        : REACTION.normal
    return Math.round(window.min + this.random() * (window.max - window.min))
  }

  decide(match: Match, id: string, now: number): MatchAction | null {
    const view = match.view(id, now)
    if (view.canBuzz) return { type: 'buzz' }
    if (view.canChoose)
      return { type: 'choice', play: this.random() < CHANCE_TO_PLAY }
    if (!view.canGuess) return null

    const question = match.questionForComputer()
    const key = JSON.stringify([id, question.id])
    const tried = this.attempts.get(key) ?? new Set<string>()
    this.attempts.set(key, tried)
    const remaining = question.answers.filter(
      (answer, i) => !view.board[i] && !tried.has(answer.label),
    )
    const inBonus = view.phase === 'bonus'
    // Harder, lower-ranked answers tend to remain after several good guesses.
    const recall = inBonus
      ? BONUS_RECALL
      : BASE_RECALL +
        (FULL_BOARD_ADVANTAGE * remaining.length) / question.answers.length
    let text: string
    if (remaining.length && this.random() < recall) {
      text = this.weightedAnswer(remaining)
    } else if (inBonus) {
      return { type: 'skip' }
    } else {
      text = this.missedAnswer(question, tried)
    }
    tried.add(text)
    return { type: 'guess', text }
  }

  private weightedAnswer(answers: Answer[]): string {
    let draw =
      this.random() * answers.reduce((sum, answer) => sum + answer.points, 0)
    for (const answer of answers) {
      draw -= answer.points
      if (draw < 0) return answer.label
    }
    return answers[answers.length - 1].label
  }

  private missedAnswer(
    question: Readonly<Question>,
    tried: Set<string>,
  ): string {
    // A survey can genuinely contain “No idea”. Use the same matcher as a human submission.
    return (
      BLANKS.find(
        (text) => !tried.has(text) && matchAnswer(question, text) < 0,
      ) ?? '.'.repeat(tried.size + 1)
    )
  }
}
