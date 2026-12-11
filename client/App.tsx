import { useEffect, useRef, useState } from 'react'
import { useParty } from '../shared/useParty'
import type { Action, MatchView } from '../shared/protocol'
import Lobby from './Lobby'
import Room from './Room'
import { Icon, Logo, Modal, ModeDescriptions, storageRead, storageWrite } from './ui'
import { sound, unlockAudio } from './sound'

function HowToPlay({ onClose }: { onClose: () => void }) {
  return <Modal title="How to play" onClose={onClose}>
    <p>Choose <strong>Play against computer</strong> to start either mode on your own. In Family Battle you captain one family and the computer captains the other.</p>
    <p>To play with friends, create a room or join with their room code. A group match can start when two players have joined.</p>
    <ModeDescriptions />
    <p>Type an answer and press Enter to submit it. A popular answer reveals its points. Scores count once, twice, then three times across the three rounds.</p>
    <p>In Family Battle, buzz in during the face-off. The winning family can play or pass. After three strikes, the other family gets one guess to steal the bank. The winning family plays Fast Money for a 200-point bonus target.</p>
    <button className="button gold" onClick={onClose}>Got it</button>
  </Modal>
}

export default function App() {
  const { view, lobby, connected, error, act, clearError, seatConflict, startAsNewPlayer } = useParty()
  const [help, setHelp] = useState(false)
  const [muted, setMuted] = useState(() => storageRead('survey-night.muted') === '1')
  const prior = useRef<MatchView | null>(null)
  const match = view?.match ?? null
  useEffect(() => {
    const prev = prior.current
    prior.current = match
    if (!match || muted) return
    if (!prev || prev.round !== match.round) sound('ready')
    else if (prev.phase !== match.phase && ['reveal','bonus-reveal','finished'].includes(match.phase)) sound('reveal')
    else if (match.strikes > prev.strikes) sound('strike')
    else if (match.bank > prev.bank) sound('answer')
  }, [match, muted])
  function dispatch(action: Action) {
    if (!muted) unlockAudio()
    act(action)
  }
  function toggleSound() {
    if (muted) { unlockAudio(); sound('answer') }
    storageWrite('survey-night.muted', muted ? '0' : '1')
    setMuted(!muted)
  }
  return <div className="app-frame">
    <header className="topbar"><div className="topbar-inner"><Logo />
      <nav aria-label="Main navigation"><span aria-current="page" className="nav-current"><Icon name="rooms" />{view ? 'Game room' : 'Game lobby'}</span>
        <button onClick={() => setHelp(true)}><Icon name="book" />How to play</button></nav>
      <div className="status-tools"><span className={`connection ${connected ? 'live' : ''}`}><i />{connected ? 'Connected' : 'Connecting'}</span>
        <button className="icon-btn sound-toggle" aria-label={muted ? 'Unmute sound' : 'Mute sound'} title={muted ? 'Unmute sound' : 'Mute sound'} onClick={toggleSound}><Icon name={muted ? 'mute' : 'volume'} /></button></div></div></header>
    {seatConflict ? <main className="shell"><section className="panel action-desk" aria-labelledby="seat-heading">
      <h1 id="seat-heading">Your seat is active in another tab</h1>
      <p role="status">{seatConflict === 'retrying' ? 'Close the other tab to resume your game here. We’ll retry for up to 90 seconds.' : 'Automatic retries have ended. Close the other tab and refresh to try this seat again.'}</p>
      <div className="turn-controls"><button className="button gold" onClick={startAsNewPlayer}>Start as a new player</button></div>
    </section></main> : view ? <Room key={view.room.code} view={view} act={dispatch} connected={connected} error={error} /> : <Lobby rooms={lobby} act={dispatch} connected={connected} error={error} clearError={clearError} />}
    <footer className="page-footer"><span>Survey Night <i /> Online Party</span><span>Surveys by <a href="https://github.com/iesl/protoqa-data">ProtoQA</a> · <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></span></footer>
    {help && <HowToPlay onClose={() => setHelp(false)} />}
  </div>
}
