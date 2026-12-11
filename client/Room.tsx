import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Action, View } from '../shared/protocol'
import Game, { Standings } from './Game'
import { Icon, Modal, modeNames, ModeIcon, teamNames } from './ui'

type RoomProps = { view: View; act: (action: Action) => void }

export function LeaveDialog({ connected, solo, onStay, onLeave }: {
  connected: boolean
  solo: boolean
  onStay: () => void
  onLeave: () => void
}) {
  return <Modal title="Leave this match?" onClose={onStay}>
    <p>{solo ? 'Your solo game will end.' : 'Your seat will be released. If too few players remain, everyone returns to the waiting room.'}</p>
    {!connected && <p className="error" role="status">Reconnecting to the room…</p>}
    <div className="actions">
      <button className="button gold" onClick={onStay}>Stay and play</button>
      <button className="button plain" onClick={onLeave} disabled={!connected}>Leave match</button>
    </div>
  </Modal>
}

function Chat({ view, act }: RoomProps) {
  const scroll = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  useEffect(() => {
    const box = scroll.current
    if (box && pinned.current) box.scrollTop = box.scrollHeight
  }, [view.messages])
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = event.currentTarget.elements.namedItem('message') as HTMLInputElement
    if (input.value.trim()) { act({ type: 'chat', text: input.value.trim() }); input.value = ''; pinned.current = true }
  }
  return <section className="panel chat-panel"><header className="panel-title"><h2><Icon name="chat" />Room chat</h2></header>
    <div className="chat-feed" ref={scroll} role="log" aria-label="Chat messages" onScroll={e => {
      const el = e.currentTarget
      pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 40
    }}>
      {view.messages.length ? view.messages.map(m => <p key={m.id}><strong>{m.name}</strong> {m.text}</p>) : <p className="muted">No messages yet.</p>}
    </div>
    <form className="inline-form chat-form" onSubmit={submit}><input name="message" aria-label="Chat message" placeholder="Message the room" maxLength={250} required autoComplete="off" /><button type="submit" aria-label="Send message" className="icon-btn"><Icon name="arrow" /></button></form>
  </section>
}

function WaitingRoom({ view, act }: RoomProps) {
  const families = view.room.mode === 'families'
  const allOnline = view.players.every(p => p.online)
  const teamsReady = !families || new Set(view.players.map(p => p.team)).size === 2
  const ready = view.players.length >= 2 && allOnline && teamsReady
  const host = view.selfId === view.hostId
  const self = view.players.find(p => p.id === view.selfId)
  return <section className="panel greenroom"><div className="waiting-art" aria-hidden="true" /><div className="waiting-content">
    <div className="on-air"><i /> Waiting room</div><h2>Take your places.</h2>
    <p>{!allOnline ? 'Waiting for players to reconnect.' : view.players.length < 2 ? 'Invite at least one other player to start the game.' : !teamsReady ? 'Each family needs a player before the game can begin.' : host ? 'Everyone is here. Start the game when you’re ready.' : 'The room host will start the game.'}</p>
    {families && <div className="teams"><span>Your family</span><div className="actions">{(['gold','blue'] as const).map(team =>
      <button key={team} className={'team team-' + team} aria-pressed={self?.team === team} onClick={() => act({ type: 'team', team })}>Join {teamNames[team]}</button>)}</div></div>}
    {host && <button className="button gold" disabled={!ready} onClick={() => act({ type: 'start' })}>Start game <Icon name="arrow" /></button>}
  </div></section>
}

function Players({ view }: { view: View }) {
  const families = view.room.mode === 'families'
  return <section className="panel"><header className="panel-title"><h2><Icon name="people" />Players</h2><span className="count">{view.room.count}/{view.room.capacity}</span></header>
    <ul className="players">{view.players.filter(player => !player.departed).map(player => {
      const role = player.computer ? 'Computer opponent' : player.id === view.hostId && !view.room.solo ? 'Host' : ''
      const details = [role, families ? teamNames[player.team] + ' family' : '', !player.online ? 'Reconnecting' : '']
      return <li key={player.id}>
        <span className={`avatar ${families ? player.team : ''}`} aria-hidden="true">{player.computer ? <Icon name="computer" /> : player.name.trim().slice(0,1).toUpperCase()}</span>
        <div><strong>{player.name}{player.id === view.selfId && <small> (you)</small>}</strong><span>{details.filter(Boolean).join(' · ')}</span></div>
      </li>
    })}</ul>
  </section>
}

export default function Room({ view, act, error, connected }: RoomProps & { error: string; connected: boolean }) {
  const [invite, setInvite] = useState('')
  const [copied, setCopied] = useState(false)
  const [confirmLeave, setConfirmLeave] = useState(false)
  useEffect(() => {
    const url = new URL(window.location.href)
    if (url.searchParams.get('room')?.trim().toUpperCase() === view.room.code) {
      url.searchParams.delete('room')
      window.history.replaceState(window.history.state, '', url)
    }
  }, [view.room.code])
  async function share() {
    const url = new URL(location.href)
    url.search = ''
    url.hash = ''
    url.searchParams.set('room', view.room.code)
    try { await navigator.clipboard.writeText(url.href); setCopied(true) }
    catch { setInvite(url.href) }
  }
  return <main className="shell room-screen">
    <div className="room-banner"><div className="room-name"><ModeIcon mode={view.room.mode} /><section><span className="overline">{view.room.solo ? 'Solo · ' : ''}{modeNames[view.room.mode]}</span><h1>{view.room.name}</h1></section></div>
      <div className="room-tools">{!view.room.solo && <><span>Room code <strong data-testid="room-code">{view.room.code}</strong></span><button className="button plain compact" onClick={share}>{copied ? 'Link copied' : 'Copy invite link'}</button></>}
      <button className="text-btn" disabled={!connected} onClick={() => view.match && view.match.phase !== 'finished' ? setConfirmLeave(true) : act({ type: 'leave' })}>Leave room</button></div>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!connected && <p className="error" role="status">Reconnecting to the room…</p>}
    <fieldset className="room-grid" disabled={!connected}><legend className="sr-only">Room controls</legend>
      {view.match ? <Game view={view} match={view.match} act={act} /> : view.room.solo ? <p role="status">Preparing your solo game…</p> : <WaitingRoom view={view} act={act} />}
      <aside className="room-aside">
        {view.match && <section className="panel"><header className="panel-title"><h2><Icon name="trophy" />Scoreboard</h2></header><Standings view={view} match={view.match} /></section>}
        <Players view={view} />{view.room.chat && !view.room.solo && <Chat view={view} act={act} />}
      </aside>
    </fieldset>
    {invite && <Modal title="Invite players" onClose={() => setInvite('')}><label className="share-label">Share this link<input readOnly value={invite} onFocus={e => e.target.select()} /></label></Modal>}
    {confirmLeave && <LeaveDialog connected={connected} solo={!!view.room.solo} onStay={() => setConfirmLeave(false)} onLeave={() => act({ type: 'leave' })} />}
  </main>
}
