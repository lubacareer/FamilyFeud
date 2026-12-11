import { useState, type FormEvent } from 'react'
import type { Action, Mode, RoomListing } from '../shared/protocol'
import { Icon, Modal, ModeDescriptions, modeNames, storageRead, storageWrite } from './ui'

type Entry = { kind: 'create' } | { kind: 'join'; code: string } | { kind: 'solo' }
const entryLabels = {
  create: { title: 'Create a room', submit: 'Create room' },
  join: { title: 'Join with a code', submit: 'Join room' },
  solo: { title: 'Play against computer', submit: 'Start solo game' },
}

function inviteCode() {
  if (typeof window === 'undefined') return ''
  return (new URLSearchParams(window.location.search).get('room') ?? '').trim().toUpperCase()
}

interface LobbyProps {
  rooms: RoomListing[]
  connected: boolean
  act: (action: Action) => void
  error: string
  clearError: () => void
}

function RoomForm({ entry, onClose, connected, act, error }: Omit<LobbyProps, 'rooms' | 'clearError'> & { entry: Entry; onClose: () => void }) {
  const create = entry.kind === 'create'
  const labels = entryLabels[entry.kind]
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const nickname = String(data.get('nickname') ?? '').trim() || 'Guest'
    storageWrite('survey-night.nickname', nickname)
    if (entry.kind === 'solo') {
      act({ type: 'solo', nickname, mode: data.get('mode') as Mode })
    } else if (create) {
      act({ type: 'create', nickname, name: String(data.get('name')).trim() || `${nickname}'s room`,
        mode: data.get('mode') as Mode, listed: data.has('listed'), chat: data.has('chat') })
    } else {
      act({ type: 'join', nickname, code: String(data.get('code')).trim().toUpperCase() })
    }
  }
  return <Modal title={labels.title} onClose={onClose}>
    <form className="entry-form" onSubmit={submit}>
      <label>Nickname<input name="nickname" maxLength={24} autoComplete="nickname" placeholder="Guest" defaultValue={storageRead('survey-night.nickname')} /></label>
      {create && <label>Room name<input name="name" maxLength={40} placeholder="Friday game night" /></label>}
      {entry.kind !== 'join' && <label><span id="game-mode-label">Game mode</span><select name="mode" aria-labelledby="game-mode-label" defaultValue="head-to-head"><option value="head-to-head">{modeNames['head-to-head']}</option><option value="families">{modeNames.families}</option></select></label>}
      {create && <>
        <label className="check"><input name="listed" type="checkbox" defaultChecked />List in public lobby</label>
        <label className="check"><input name="chat" type="checkbox" defaultChecked />Enable room chat</label>
      </>}
      {entry.kind === 'join' && <label>Room code<input name="code" autoCapitalize="characters" autoComplete="off" spellCheck={false} required placeholder="Enter code" className="code-input" defaultValue={entry.code} maxLength={10} /></label>}
      {error && <p role="alert" className="error">{error}</p>}
      <button className="button gold" type="submit" disabled={!connected}>{labels.submit} <Icon name="arrow" /></button>
    </form>
  </Modal>
}

export default function Lobby({ rooms, connected, act, error, clearError }: LobbyProps) {
  const [entry, setEntry] = useState<Entry | null>(() => {
    const code = inviteCode()
    return code ? { kind: 'join', code } : null
  })
  const [filter, setFilter] = useState<Mode | ''>('')
  const open = (next: Entry | null) => { clearError(); setEntry(next) }
  const filtered = rooms.filter(room => !filter || room.mode === filter)

  return <main className="shell">
    <section className="stage-banner" aria-labelledby="lobby-title">
      <div className="banner-art" aria-hidden="true" />
      <div className="banner-content">
        <div className="on-air"><i /> Online party</div>
        <h1 id="lobby-title">Game Lobby</h1>
        <p>Guess the most popular answers. Challenge the computer or take the board with friends.</p>
        <div className="lobby-play">
          <button className="button gold" onClick={() => open({ kind: 'solo' })}><Icon name="computer" />Play against computer</button>
        </div>
        <div className="actions group-play">
          <button className="button glass" onClick={() => open({ kind: 'create' })}><Icon name="plus" />Create a room</button>
          <button className="button glass" onClick={() => open({ kind: 'join', code: '' })}><Icon name="key" />Join with a code</button>
        </div>
      </div>
    </section>
    {error && !entry && <p className="error" role="alert">{error}</p>}
    <div className="lobby-grid">
      <section className="panel room-browser">
        <header className="panel-title"><h2><Icon name="rooms" />Public rooms</h2><label className="filter"><span className="sr-only">Filter rooms by mode</span><select value={filter} onChange={e => setFilter(e.target.value as Mode | '')}><option value="">All modes</option><option value="head-to-head">Head to Head</option><option value="families">Family Battle</option></select></label></header>
        <div className="room-list" role="list" aria-label="Public rooms">
          <div className="table-head"><span>Room</span><span>Mode</span><span>Players</span></div>
          {filtered.map(room => <div key={room.code} role="listitem"><button className="room-row" disabled={!connected || room.playing || room.count >= room.capacity}
            onClick={() => open({ kind: 'join', code: room.code })}>
            <strong>{room.name}</strong><span>{modeNames[room.mode]}</span><span>{room.count}/{room.capacity} {room.playing ? '· In game' : '›'}</span>
          </button></div>)}
          {!filtered.length && <div className="empty"><span className="empty-signal"><Icon name="signal" /></span>
            <strong>{!connected ? 'Connecting to the lobby…' : filter ? 'No rooms in this mode' : 'No open rooms yet'}</strong>
            <p>{filter ? 'Choose another mode or open a room.' : 'Create a room and invite friends to play.'}</p></div>}
        </div>
      </section>
      <aside className="panel modes-panel"><header className="panel-title"><h2><Icon name="book" />Game modes</h2></header><ModeDescriptions /></aside>
    </div>
    {entry && <RoomForm entry={entry} onClose={() => open(null)} connected={connected} act={act} error={error} />}
  </main>
}
