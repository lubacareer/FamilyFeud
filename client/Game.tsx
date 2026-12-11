import { useEffect, useState, type FormEvent } from 'react'
import type { Action, MatchView, Phase, View } from '../shared/protocol'
import { Icon, teamNames } from './ui'
import { studioNow } from '../shared/studioClock'

const phaseNames: Record<Phase, string> = {
  guess: 'Survey board', faceoff: 'Face-off', 'play-pass': 'Play or pass', turn: 'Survey board',
  steal: 'Chance to steal', reveal: 'Board reveal', bonus: 'Fast Money', 'bonus-reveal': 'Fast Money results', finished: 'Final scores',
}

function Clock({ deadline }: { deadline: number }) {
  const [, redraw] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => redraw(tick => tick + 1), 250)
    return () => window.clearInterval(id)
  }, [])
  const seconds = Math.max(0, Math.ceil((deadline - studioNow()) / 1000))
  return <span className={`clock ${seconds <= 5 ? 'urgent' : ''}`} role="timer" aria-label={`${seconds} seconds remaining`}>{seconds}<small>s</small></span>
}

function AnswerControls({ match, act }: { match: MatchView; act: (action: Action) => void }) {
  function answer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = event.currentTarget.elements.namedItem('answer') as HTMLInputElement
    if (!input.value.trim()) return
    act({ type: 'guess', text: input.value.trim() })
    input.value = ''
    input.focus()
  }
  return <div className="turn-controls">
    {match.canGuess && <form className="inline-form" onSubmit={answer}>
      <label className="sr-only" htmlFor="answer-input">Your answer</label>
      <input id="answer-input" name="answer" placeholder="Your answer" autoComplete="off" maxLength={100} required />
      <button className="button gold" type="submit">Submit answer</button>
      {match.phase === 'bonus' && <button className="button plain" type="button" onClick={() => act({ type: 'skip' })}>Skip</button>}
    </form>}
    {match.canBuzz && <button className="button gold buzzer" onClick={() => act({ type: 'buzz' })}><Icon name="bolt" />Buzz in</button>}
    {match.canChoose && <div className="actions"><button className="button gold" onClick={() => act({ type: 'choice', play: true })}>Play</button><button className="button plain" onClick={() => act({ type: 'choice', play: false })}>Pass</button></div>}
    {match.canAdvance && <button className="button gold" onClick={() => act({ type: 'advance' })}>Next <Icon name="arrow" /></button>}
  </div>
}

function BonusResults({ bonus }: { bonus: NonNullable<MatchView['bonus']> }) {
  return <div className="bonus-results"><div className="bonus-score">Bonus total <strong>{bonus.total} / 200</strong></div>
    {bonus.rows.map((row, index) => <div className="bonus-row" key={index}><div><strong>{row.prompt}</strong><p>{row.first} <span> / </span> {row.second}</p></div><b>{row.points}</b></div>)}
  </div>
}

export function scoreName(view: View, key: string) {
  if (view.room.mode === 'families' && (key === 'gold' || key === 'blue')) return `${teamNames[key]} family`
  return view.players.find(p => p.id === key)?.name ?? 'Player'
}

export function Standings({ view, match }: { view: View; match: MatchView }) {
  const current = new Set(view.players.filter(player => !player.departed).map(player => player.id))
  const scores = Object.entries(match.scores)
    .filter(([id]) => view.room.mode === 'families' || current.has(id))
    .sort((a, b) => b[1] - a[1])
  return <ol className="standings">{scores.map(([id, points]) => {
    const soloFamily = view.room.solo && view.room.mode === 'families' ? view.players.find(player => player.team === id) : undefined
    return <li key={id}><span>{scoreName(view, id)}{soloFamily && <small>{soloFamily.computer ? 'Computer' : 'You'}</small>}</span><strong>{points}</strong></li>
  })}</ol>
}

function rematchLabel(view: View) {
  if (view.room.solo) return 'Play again'
  const members = view.players.filter(player => !player.departed)
  const missingFamily = view.room.mode === 'families' && new Set(members.map(player => player.team)).size < 2
  return members.length < 2 || missingFamily ? 'Reopen room' : 'Play again'
}

export default function Game({ view, match, act }: { view: View; match: MatchView; act: (action: Action) => void }) {
  const active = view.players.find(p => p.id === match.activeId)
  if (match.phase === 'finished') return <section className="panel final-stage" data-testid="match-stage" data-phase={match.phase} data-round={match.round}>
    <span className="winner-star"><Icon name="trophy" /></span><div className="overline">Final scores</div>
    <h2>{match.winners.length > 1 ? 'A shared victory!' : `${match.winners.length ? scoreName(view, match.winners[0]) : 'The match'} wins!`}</h2>
    <p role="status">{match.message}</p>
    <Standings view={view} match={match} />
    {match.bonus && <BonusResults bonus={match.bonus} />}
    {view.hostId === view.selfId && <button className="button gold" onClick={() => act({ type: 'rematch' })}>{rematchLabel(view)}<Icon name="arrow" /></button>}
  </section>

  return <section className="panel game-panel" data-testid="match-stage" data-phase={match.phase} data-round={match.round}>
    <header className="panel-title"><h2><Icon name="rooms" />{phaseNames[match.phase]}</h2>{match.deadline && <Clock deadline={match.deadline} />}</header>
    <div className="board-stage">
      <div className="board-intro"><span>{match.bonus ? `Pass ${match.bonus.pass} · Question ${match.bonus.index + 1} of 5` : `Round ${match.round}`}</span>
        {!match.bonus && <span>{match.multiplier}× points</span>}</div>
      <h3 data-testid="survey-prompt">{match.phase === 'bonus-reveal' ? 'Survey results' : match.prompt}</h3>
      {match.board.length > 0 && <ol className="answer-board">{match.board.map((answer, index) =>
        <li key={index} className={answer ? 'flipped' : ''} aria-label={!answer ? `Answer ${index + 1} hidden` : undefined}>
          {answer ? <><strong>{answer.label}</strong><b>{answer.points}</b></> : <span>{index + 1}</span>}
        </li>)}</ol>}
      {match.phase === 'bonus-reveal' && match.bonus && <BonusResults bonus={match.bonus} />}
      {!match.bonus && <div className="board-stats"><span>Round bank <strong>{match.bank}</strong></span>
        <span aria-label={`${match.strikes} strikes`} className="strikes">Strikes <b aria-hidden="true">{[0,1,2].map(i => <i key={i} className={i < match.strikes ? 'hit' : ''}>×</i>)}</b></span></div>}
    </div>
    <div className="action-desk">
      {active && <span className="overline">{active.id === view.selfId ? 'Your turn' : `${active.name} is up`}</span>}
      <div role="status" aria-live="polite">
        <p>{match.message}</p>
        {view.room.solo && match.phase === 'guess' && !match.canGuess && <span className="overline">Waiting for the computer</span>}
      </div>
      <AnswerControls key={`${match.round}-${match.phase}-${match.bonus?.pass ?? ''}`} match={match} act={act} />
    </div>
  </section>
}
