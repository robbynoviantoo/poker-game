import { useEffect, useMemo, useState } from 'react'
import { sortHand, type Card, type PrivateRoomState, type PublicRoomState, type RoomListItem } from '@pokeran/game'

type PlayerSession = { room: string; playerId: string; playerName: string; reconnectToken: string }
const sessionKey = 'pokeran:session'
const saveSession = (session: PlayerSession) => window.localStorage.setItem(sessionKey, JSON.stringify(session))
const readSession = (): PlayerSession | null => {
  try {
    const value = window.localStorage.getItem(sessionKey)
    if (!value) return null
    const session = JSON.parse(value) as Partial<PlayerSession>
    return session.room && session.playerId && session.playerName && session.reconnectToken
      ? session as PlayerSession
      : null
  } catch {
    window.localStorage.removeItem(sessionKey)
    return null
  }
}
const clearSession = () => window.localStorage.removeItem(sessionKey)
import { getMessages } from './i18n/messages.ts'

const text = getMessages()
const suitSymbols: Record<Card['suit'], string> = {
  spades: '♠', hearts: '♥', diamonds: '♦', clubs: '♣'
}

const suitNames: Record<Card['suit'], string> = {
  spades: text.suits.spades, hearts: text.suits.hearts, diamonds: text.suits.diamonds, clubs: text.suits.clubs
}

type View = 'home' | 'room'
type HomeMode = 'create' | 'rooms'
type LeaderboardEntry = { playerId: string; displayName: string; rounds: number; wins: number; losses: number }

export default function App() {
  const [socket, setSocket] = useState<WebSocket | null>(null)
  const [view, setView] = useState<View>('home')
  const [room, setRoom] = useState<PrivateRoomState | null>(null)
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])
  const [error, setError] = useState('')
  const [connected, setConnected] = useState(false)
  const [mode, setMode] = useState<HomeMode>('create')
  const [rooms, setRooms] = useState<RoomListItem[]>([])
  const [playerName, setPlayerName] = useState('')
  const [joinCode, setJoinCode] = useState('')
  const [inviteRoomCode, setInviteRoomCode] = useState('')
  const [inviteCopied, setInviteCopied] = useState(false)
  const [deckCount, setDeckCount] = useState('0')
  const [seatCount, setSeatCount] = useState('0')
  const [idleTimeoutSeconds, setIdleTimeoutSeconds] = useState('0')
  const [loseOnLastCardTwo, setLoseOnLastCardTwo] = useState(true)
  const [selectedCards, setSelectedCards] = useState<string[]>([])
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const requestedRoom = new URLSearchParams(window.location.search).get('room')?.trim() ?? ''
    const code = requestedRoom || readSession()?.room
    if (!code) return
    // invite link (?room=) or saved session: open the join view for that room
    setInviteRoomCode(code)
    setJoinCode(code)
    setMode('rooms')
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    // dev: Vite (5173) + server (3000); production: server serves the web build, so same origin
    const wsPort = import.meta.env.VITE_WS_PORT ?? (import.meta.env.DEV ? '3000' : '')
    const wsHost = import.meta.env.VITE_WS_HOST ?? (wsPort ? window.location.hostname : window.location.host)
    const ws = new WebSocket(import.meta.env.VITE_WS_URL ?? `${wsProtocol}//${wsHost}${wsPort ? `:${wsPort}` : ''}/ws`)
    ws.onopen = () => {
      setConnected(true)
      ws.send(JSON.stringify({ type: 'listRooms' }))
      const saved = readSession()
      const requestedRoom = new URLSearchParams(window.location.search).get('room')?.trim() ?? ''
      if (saved && (!requestedRoom || requestedRoom === saved.room)) {
        ws.send(JSON.stringify({ type: 'reconnect', payload: { joinCode: saved.room, playerId: saved.playerId, reconnectToken: saved.reconnectToken } }))
      }
    }
    ws.onclose = () => setConnected(false)
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data) as { type: string; payload: any }
      if (message.type === 'roomList') {
        setRooms(message.payload ?? [])
      } else if (message.type === 'roomSnapshot') {
        const snapshot = message.payload as PrivateRoomState
        setRoom(snapshot)
        const self = snapshot.public.players.find((player) => player.playerId === snapshot.playerId)
        saveSession({ room: snapshot.public.joinCode, playerId: snapshot.playerId, playerName: self?.displayName ?? '', reconnectToken: snapshot.reconnectToken })
        setView('room')
        setError('')
      } else if (message.type === 'roomLeaderboard') {
        setLeaderboard(message.payload ?? [])
      } else if (message.type === 'actionRejected') {
        const code = message.payload?.code
        if (code === 'SESSION_INVALID') {
          // saved room no longer exists: silently drop it (keep the invite prompt only if the URL asks for it)
          clearSession()
          if (!new URLSearchParams(window.location.search).get('room')?.trim()) { setInviteRoomCode(''); setJoinCode('') }
          return
        }
        setError(code === 'ROOM_FULL' ? text.errors.roomFull : code === 'ROOM_UNAVAILABLE' ? text.errors.roomUnavailable : message.payload?.message ?? text.errors.actionRejected)
      } else if (message.type === 'roomClosed') {
        clearSession()
        setRoom(null)
        setView('home')
        setError(text.errors.roomClosed)
      }
    }
    setSocket(ws)
    const roomListTimer = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'listRooms' }))
    }, 3000)
    return () => {
      window.clearInterval(roomListTimer)
      ws.close()
    }
  }, [])

  function send(type: string, payload: Record<string, unknown> = {}) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setError(text.errors.disconnected)
      return
    }
    socket.send(JSON.stringify({ type, payload }))
  }

  function createRoom() {
    if (!playerName.trim()) return setError(text.errors.playerNameRequired)
    send('createRoom', { playerName, deckCount: Number(deckCount || 0), seatCount: Number(seatCount || 0), idleTimeoutSeconds: Number(idleTimeoutSeconds || 0), loseOnLastCardTwo })
  }

  function joinRoom(roomCode = joinCode) {
    if (!playerName.trim() || !roomCode.trim()) return setError(text.errors.joinFieldsRequired)
    send('joinRoom', { joinCode: roomCode, playerName })
  }

  async function copyInviteLink() {
    if (!publicRoom) return
    const invite = new URL(window.location.href)
    invite.search = ''
    invite.searchParams.set('room', publicRoom.joinCode)
    const inviteLink = invite.toString()
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(inviteLink)
      } else {
        throw new Error('Clipboard API unavailable')
      }
    } catch {
      const input = document.createElement('textarea')
      input.value = inviteLink
      input.setAttribute('readonly', '')
      input.style.position = 'fixed'
      input.style.opacity = '0'
      document.body.appendChild(input)
      input.select()
      const copied = document.execCommand('copy')
      input.remove()
      if (!copied) {
        setError(text.room.inviteCopyFailed)
        return
      }
    }
    setError('')
    setInviteCopied(true)
    window.setTimeout(() => setInviteCopied(false), 1800)
  }

  const publicRoom = room?.public
  const currentPlayer = publicRoom?.players.find((player) => player.playerId === room?.playerId)
  const isHost = currentPlayer?.isHost ?? false
  const isTurn = publicRoom?.round?.activePlayerId === room?.playerId
  const canPlay = isTurn && currentPlayer?.roundStatus === 'active'
  const turnSeconds = publicRoom?.round?.turnDeadline ? Math.max(0, Math.ceil((publicRoom.round.turnDeadline - now) / 1000)) : null
  const inheritanceSeconds = publicRoom?.round?.inheritanceDeadline ? Math.max(0, Math.ceil((publicRoom.round.inheritanceDeadline - now) / 1000)) : null

  if (view === 'home') {
    return (
      <main className="shell home-shell">
        <section className="hero">
          <p className="eyebrow">{text.home.eyebrow}</p>
          <h1>Poker<span>an</span></h1>
        </section>
        <section className="panel entry-panel">
          <div className="tabs">
            <button className={mode === 'create' ? 'tab active' : 'tab'} onClick={() => setMode('create')}>{text.home.createTab}</button>
            <button className={mode === 'rooms' ? 'tab active' : 'tab'} onClick={() => { setMode('rooms'); send('listRooms') }}>{text.home.onlineRoomsTab}</button>
          </div>
          <label>{text.home.playerName}<input value={playerName} onChange={(event) => setPlayerName(event.target.value)} placeholder={text.home.playerNamePlaceholder} maxLength={24} /></label>
          {mode === 'create' ? (
            <>
              <div className="form-grid">
                <label>{text.home.deckCount}<input type="number" min={1} max={60} value={deckCount} onChange={(event) => setDeckCount(event.target.value)} /></label>
                <label>{text.home.seatCount}<input type="number" min={2} max={50} value={seatCount} onChange={(event) => setSeatCount(event.target.value)} /></label>
                <label>{text.home.idleTimeout}<input type="number" min={3} max={300} value={idleTimeoutSeconds} onChange={(event) => setIdleTimeoutSeconds(event.target.value)} /></label>
              </div>
              <label className="checkbox"><input type="checkbox" checked={loseOnLastCardTwo} onChange={(event) => setLoseOnLastCardTwo(event.target.checked)} /> {text.home.loseOnLastCardTwo}</label>
              <button className="primary-button" onClick={createRoom}>{text.home.createButton}</button>
            </>
          ) : (
            <section className="room-list-panel">
              {inviteRoomCode && <div className="invite-notice"><span>{text.home.inviteRoom}: <strong>{inviteRoomCode}</strong></span><button className="primary-button" disabled={!playerName.trim()} onClick={() => joinRoom(inviteRoomCode)}>{text.home.enterRoom}</button></div>}
              <div className="room-list-heading"><span className="eyebrow">{text.home.onlineRoomsTab}</span><button className="ghost-button" onClick={() => send('listRooms')}>{text.home.refreshRooms}</button></div>
              {rooms.length === 0 ? <p className="muted">{text.home.noRooms}</p> : <div className="room-list">{rooms.map((onlineRoom) => <article className="room-list-item" key={onlineRoom.roomId}><div><strong>{onlineRoom.displayName}</strong><p>{text.home.roomPlayers(onlineRoom.onlinePlayers, onlineRoom.seatCount)} · {onlineRoom.deckCount} deck</p></div><button className="primary-button" disabled={!playerName.trim()} onClick={() => joinRoom(onlineRoom.joinCode)}>{text.home.enterRoom}</button></article>)}</div>}
            </section>
          )}
          <p className={connected ? 'connection online' : 'connection'}>{connected ? text.home.connected : text.home.connecting}</p>
          {error && <p className="error">{error}</p>}
        </section>
      </main>
    )
  }

  if (!publicRoom || !room) return null

  return (
    <main className="shell room-shell">
      <header className="topbar">
        <div><p className="eyebrow">{text.room.eyebrow}</p><h2>{publicRoom.displayName}</h2><span className="room-code">{text.room.code(publicRoom.joinCode)}</span></div>
        <div className="top-actions"><span className={connected ? 'status-pill online' : 'status-pill'}>{connected ? text.room.online : text.room.offline}</span><button className="ghost-button" onClick={copyInviteLink}>{inviteCopied ? text.room.inviteCopied : text.room.shareInvite}</button><button className="ghost-button" onClick={() => send('getRoomLeaderboard')}>{text.room.leaderboardButton}</button>{isHost && <button className="danger-button" onClick={() => send('closeRoom')}>{text.room.closeButton}</button>}</div>
      </header>
      {error && <div className="error-banner">{error}</div>}
      {publicRoom.status === 'lobby' && <Lobby room={publicRoom} isHost={isHost} onStart={() => send('startRound')} />}
      {publicRoom.status === 'betweenRounds' && <BetweenRounds room={publicRoom} isHost={isHost} onStart={() => send('startRound')} leaderboard={leaderboard} />}
      {publicRoom.status === 'inRound' && publicRoom.round && <GameTable room={publicRoom} privateState={room} selectedCards={selectedCards} setSelectedCards={setSelectedCards} canPlay={canPlay} isTurn={isTurn} turnSeconds={turnSeconds} inheritanceSeconds={inheritanceSeconds} onPlay={() => { send('playCards', { cardIds: selectedCards }); setSelectedCards([]) }} onPass={() => send('pass')} />}
    </main>
  )
}

function Lobby({ room, isHost, onStart }: { room: PublicRoomState; isHost: boolean; onStart: () => void }) {
  return <section className="lobby-layout"><div className="panel welcome-card"><p className="eyebrow">{text.room.lobbyEyebrow}</p><h1>{text.room.lobbyTitle}</h1><p>{text.room.lobbyDescription}</p>{isHost && <button className="primary-button" onClick={onStart}>{text.room.shuffleStart}</button>}</div><SeatGrid room={room} /></section>
}

function BetweenRounds({ room, isHost, onStart, leaderboard }: { room: PublicRoomState; isHost: boolean; onStart: () => void; leaderboard: LeaderboardEntry[] }) {
  return <section className="lobby-layout"><div className="panel welcome-card"><p className="eyebrow">{text.room.roundCompleteEyebrow}</p><h1>{text.room.roundCompleteTitle}</h1><p>{text.room.roundCompleteDescription}</p>{isHost && <button className="primary-button" onClick={onStart}>{text.room.nextRoundButton}</button>}</div><div className="panel"><h3>{text.room.leaderboardTitle}</h3>{leaderboard.length ? <Leaderboard rows={leaderboard} /> : <p className="muted">{text.room.leaderboardEmpty}</p>}</div></section>
}

function SeatGrid({ room }: { room: PublicRoomState }) {
  return <div className="seat-grid">{room.players.map((player) => <article className={`seat-card ${player.isHost ? 'host' : ''}`} key={player.playerId}><div className="seat-number">{player.seatCode}</div><div><strong>{player.displayName}</strong><p>{player.isHost ? text.room.host : player.online ? text.room.online : text.room.offline}</p></div><span className={player.online ? 'dot online' : 'dot'} /></article>)}</div>
}

function GameTable({ room, privateState, selectedCards, setSelectedCards, canPlay, isTurn, turnSeconds, inheritanceSeconds, onPlay, onPass }: { room: PublicRoomState; privateState: PrivateRoomState; selectedCards: string[]; setSelectedCards: (value: string[]) => void; canPlay: boolean; isTurn: boolean; turnSeconds: number | null; inheritanceSeconds: number | null; onPlay: () => void; onPass: () => void }) {
  const play = room.round?.lastPlay
  const activePlayer = room.players.find((player) => player.playerId === room.round?.activePlayerId)?.displayName ?? '-'
  const turnMode = room.round?.turnMode === 'lead' ? text.room.leadMode : text.room.respondMode
  const selected = useMemo(() => new Set(selectedCards), [selectedCards])
  const hand = useMemo(() => sortHand(privateState.hand), [privateState.hand])
  return <section className="game-layout"><aside className="panel side-panel"><div className="side-heading"><span className="eyebrow">{text.room.players}</span><span>{room.round?.roundNumber ? text.room.round(room.round.roundNumber) : ''}</span></div><SeatGrid room={room} /><div className="rule-note">{text.room.ruleNote}</div></aside><section className="table-area"><div className="table-status"><span className={isTurn ? 'turn-badge active' : 'turn-badge'}>{text.room.currentTurn(activePlayer, turnMode)}{isTurn ? ` — ${text.room.turnYou}` : ''}</span>{inheritanceSeconds !== null && <span className="timer inheritance">{text.room.inheritanceTimer(inheritanceSeconds)}</span>}{turnSeconds !== null && <span className="timer">{text.room.idleTimer(turnSeconds)}</span>}</div><div className="felt"><p className="eyebrow">{text.room.lastCardEyebrow}</p>{play ? <div className="played-cards">{play.cards.map((card) => <CardView card={card} key={card.id} small />)}</div> : <p className="muted">{text.room.noCardsPlayed}</p>}<p className="play-caption">{play ? text.room.played(room.players.find((p) => p.playerId === play.playerId)?.displayName ?? 'Pemain', play.combination.type) : text.room.openingHint}</p></div><div className="hand-panel"><div className="hand-heading"><div><p className="eyebrow">{text.room.handEyebrow}</p><h3>{text.room.cardCount(privateState.hand.length)}</h3></div><div className="action-buttons"><button className="ghost-button" disabled={!canPlay || !play} onClick={onPass}>{text.room.passButton}</button><button className="primary-button" disabled={!canPlay || !selectedCards.length} onClick={onPlay}>{text.room.playButton(selectedCards.length)}</button></div></div><div className="hand-cards">{hand.map((card) => <button className={`card-button ${selected.has(card.id) ? 'selected' : ''}`} disabled={!canPlay || card.playable === false} onClick={() => setSelectedCards(selected.has(card.id) ? selectedCards.filter((id) => id !== card.id) : [...selectedCards, card.id])} key={card.id}><CardView card={card} /></button>)}</div></div></section></section>
}

function CardView({ card, small = false }: { card: Card; small?: boolean }) {
  const red = card.suit === 'hearts' || card.suit === 'diamonds'
  return <span className={`card ${small ? 'small' : ''} ${red ? 'red' : ''} ${card.playable === false ? 'locked' : ''}`} aria-label={`${card.rank} ${suitNames[card.suit]}${card.playable === false ? ' terkunci' : ''}`}><b>{card.rank}</b><span>{suitSymbols[card.suit]}</span></span>
}

function Leaderboard({ rows }: { rows: LeaderboardEntry[] }) {
  return <div className="leaderboard">{rows.map((row, index) => <div className="leaderboard-row" key={row.playerId}><b>#{index + 1}</b><span>{row.displayName}</span><span>{text.leaderboard.wins(row.wins)}</span><strong>{text.leaderboard.losses(row.losses)}</strong></div>)}</div>
}
