import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { findFirstBombIds, getBeatingCardIds, hasBomb, sortHand, type Card, type PrivateRoomState, type PublicRoomState, type RoomListItem } from '@pokeran/game'
import { CourtCardArt, PipCardArt, type CourtRank, type PipRank } from './courtArt'
import {
  decodeAudioFile,
  encodeTrimmedWav,
  getAllClipVolumes,
  getBacksoundVolume,
  getClipVolume,
  getMutedSoundboardPlayerIds,
  getSoundVolume,
  isBacksoundEnabled,
  isSoundMuted,
  playAudioSlice,
  playCardHoverSound,
  playCardSelectSound,
  playCardsPlayedSound,
  playDealSound,
  playOpponentTurnSound,
  playPassSound,
  playPokerFireSfx,
  playPokerGrandSound,
  playRoundCompleteSound,
  playRoundLoseSound,
  playShuffleRiffleSound,
  playSoundboardClip,
  playTurnTimeoutSound,
  playTurnWarningSound,
  playYourTurnSound,
  setBacksoundEnabled,
  setBacksoundVolume,
  setClipVolume,
  setSoundMuted,
  setSoundVolume,
  toggleMutedSoundboardPlayer,
  unlockAudio
} from './audio/soundEffects.ts'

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

type View = 'home' | 'room' | 'soundboard'
type HomeMode = 'create' | 'rooms'
type LeaderboardEntry = { playerId: string; displayName: string; rounds: number; wins: number; losses: number }
type SoundboardClip = { id: string; name: string; mimeType: string; durationSeconds: number; volumePercent?: number; createdAt: number }
type FloatingReaction = { id: string; kind: 'emote' | 'soundboard'; playerId: string; displayName: string; label: string; offsetX: number; driftX: number }

const QUICK_EMOTES = ['😂', '🔥', '😎', '😱', '😭', '👏', '💣', '👑'] as const

function getApiBaseUrl(): string {
  const wsPort = import.meta.env.VITE_WS_PORT ?? (import.meta.env.DEV ? '3000' : '')
  const wsHost = import.meta.env.VITE_WS_HOST ?? (wsPort ? window.location.hostname : window.location.host)
  const apiProtocol = window.location.protocol === 'https:' ? 'https:' : 'http:'
  return import.meta.env.VITE_API_URL ?? `${apiProtocol}//${wsHost}${wsPort ? `:${wsPort}` : ''}`
}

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
  const [idleTimeoutSeconds, setIdleTimeoutSeconds] = useState('0')
  const [loseOnLastCardTwo, setLoseOnLastCardTwo] = useState(true)
  const [selectedCards, setSelectedCards] = useState<string[]>([])
  const [queuedSkip, setQueuedSkip] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [soundMuted, setSoundMutedState] = useState(() => isSoundMuted())
  const [soundVolume, setSoundVolumeState] = useState(() => getSoundVolume())
  const [bgmEnabled, setBgmEnabledState] = useState(() => isBacksoundEnabled())
  const [bgmVolume, setBgmVolumeState] = useState(() => getBacksoundVolume())
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [roundResultModalOpen, setRoundResultModalOpen] = useState(false)
  const [declinedBombKey, setDeclinedBombKey] = useState<string | null>(null)
  const [leaderboardDrawerOpen, setLeaderboardDrawerOpen] = useState(false)
  const [soundboardClips, setSoundboardClips] = useState<SoundboardClip[]>([])
  const [clipVolumes, setClipVolumes] = useState<Record<string, number>>(() => getAllClipVolumes())
  const [mutedSoundboardIds, setMutedSoundboardIds] = useState<string[]>(() => getMutedSoundboardPlayerIds())
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([])
  const [dealingState, setDealingState] = useState<{ key: string; cardCount: number; openingTurn: boolean } | null>(null)
  const [pokerFireBurst, setPokerFireBurst] = useState<{ key: string; cards: Card[]; playerId: string; playedAt: number } | null>(null)
  const [turnSplash, setTurnSplash] = useState<{ key: string; mode: string } | null>(null)
  const apiBaseUrl = useMemo(() => getApiBaseUrl(), [])
  const roomRef = useRef<PrivateRoomState | null>(null)
  roomRef.current = room
  const soundboardClipsRef = useRef<SoundboardClip[]>([])
  soundboardClipsRef.current = soundboardClips
  const mutedSoundboardIdsRef = useRef<string[]>([])
  mutedSoundboardIdsRef.current = mutedSoundboardIds
  const lastTurnSplashKeyRef = useRef<string | null>(null)
  const animatedRoundsRef = useRef<Set<string>>(new Set())
  const lastWarnedTurnRef = useRef<string | null>(null)
  const autoSkipKeyRef = useRef<string | null>(null)
  const prevSnapshotRef = useRef<{
    roomId: string
    status: PublicRoomState['status']
    roundNumber: number
    activePlayerId: string | null
    playCount: number
    playedAt: number | null
    passedCount: number
    canPlay: boolean
  } | null>(null)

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
    fetch(`${apiBaseUrl}/api/soundboard`)
      .then((res) => (res.ok ? res.json() : []))
      .then((list: SoundboardClip[]) => {
        if (Array.isArray(list)) setSoundboardClips(list)
      })
      .catch(() => {})
  }, [apiBaseUrl])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const handleUnlock = () => unlockAudio()
    window.addEventListener('pointerdown', handleUnlock, { passive: true })
    window.addEventListener('keydown', handleUnlock, { passive: true })
    return () => {
      window.removeEventListener('pointerdown', handleUnlock)
      window.removeEventListener('keydown', handleUnlock)
    }
  }, [])

  useEffect(() => {
    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    // dev: Vite (5173) + server (3000); production: server serves the web build, so same origin
    const wsPort = import.meta.env.VITE_WS_PORT ?? (import.meta.env.DEV ? '3000' : '')
    const wsHost = import.meta.env.VITE_WS_HOST ?? (wsPort ? window.location.hostname : window.location.host)
    const wsUrl = import.meta.env.VITE_WS_URL ?? `${wsProtocol}//${wsHost}${wsPort ? `:${wsPort}` : ''}/ws`

    let activeWs: WebSocket | null = null
    let reconnectTimer: number | null = null
    let disposed = false

    const resetToHome = (bannerError: string, closedJoinCode?: string) => {
      clearSession()
      setRoom(null)
      setLeaderboard([])
      setSelectedCards([])
      setQueuedSkip(false)
      setDeclinedBombKey(null)
      setRoundResultModalOpen(false)
      setLeaderboardDrawerOpen(false)
      setDealingState(null)
      setPokerFireBurst(null)
      setFloatingReactions([])
      const url = new URL(window.location.href)
      const urlRoom = url.searchParams.get('room')?.trim() ?? ''
      if (urlRoom && (!closedJoinCode || urlRoom === closedJoinCode)) {
        url.searchParams.delete('room')
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
      }
      if (!urlRoom || (closedJoinCode && urlRoom === closedJoinCode)) {
        setInviteRoomCode('')
        setJoinCode('')
      }
      setView('home')
      setError(bannerError)
      if (activeWs?.readyState === WebSocket.OPEN) {
        activeWs.send(JSON.stringify({ type: 'listRooms' }))
      }
    }

    const connect = () => {
      if (disposed) return
      const ws = new WebSocket(wsUrl)
      activeWs = ws
      setSocket(ws)

      ws.onopen = () => {
        if (disposed || activeWs !== ws) return
        setConnected(true)
        ws.send(JSON.stringify({ type: 'listRooms' }))
        const saved = readSession()
        const requestedRoom = new URLSearchParams(window.location.search).get('room')?.trim() ?? ''
        if (saved && (!requestedRoom || requestedRoom === saved.room)) {
          ws.send(JSON.stringify({ type: 'reconnect', payload: { joinCode: saved.room, playerId: saved.playerId, reconnectToken: saved.reconnectToken } }))
        }
      }

      ws.onclose = () => {
        if (activeWs === ws) setConnected(false)
        if (!disposed) {
          if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
          reconnectTimer = window.setTimeout(connect, 1500)
        }
      }

      ws.onmessage = (event) => {
        if (disposed || activeWs !== ws) return
        const message = JSON.parse(event.data) as { type: string; payload: any }
        if (message.type === 'roomList') {
          setRooms(message.payload ?? [])
        } else if (message.type === 'roomSnapshot') {
          const snapshot = message.payload as PrivateRoomState
          if (snapshot.public.status === 'closed') {
            resetToHome(text.errors.roomClosed, snapshot.public.joinCode)
            return
          }
          setRoom(snapshot)
          const self = snapshot.public.players.find((player) => player.playerId === snapshot.playerId)
          if (self?.displayName) setPlayerName((prev) => (prev === self.displayName ? prev : self.displayName))
          saveSession({ room: snapshot.public.joinCode, playerId: snapshot.playerId, playerName: self?.displayName ?? '', reconnectToken: snapshot.reconnectToken })
          setView((currentView) => (currentView === 'soundboard' ? 'soundboard' : 'room'))
          setError('')
        } else if (message.type === 'roomLeaderboard') {
          setLeaderboard(message.payload ?? [])
        } else if (message.type === 'soundboardUpdated') {
          if (Array.isArray(message.payload)) setSoundboardClips(message.payload)
        } else if (message.type === 'roomEmote' || message.type === 'roomSoundboard') {
          const item = message.payload as { id: string; playerId: string; displayName: string; emote?: string; clipId?: string; clipName?: string }
          const players = roomRef.current?.public.players ?? []
          const playerIndex = players.findIndex((p) => p.playerId === item.playerId)
          const ratio = players.length > 1 && playerIndex >= 0 ? (playerIndex + 0.5) / players.length : 0.5
          const jitter = (Math.random() - 0.5) * 14
          const offsetX = Math.min(84, Math.max(16, Math.round(ratio * 100 + jitter)))
          const driftX = Math.round((Math.random() - 0.5) * 44)
          const label = message.type === 'roomEmote' ? (item.emote ?? '😂') : `🔊 ${item.clipName ?? ''}`
          const reaction: FloatingReaction = {
            id: item.id ?? crypto.randomUUID(),
            kind: message.type === 'roomEmote' ? 'emote' : 'soundboard',
            playerId: item.playerId,
            displayName: item.displayName,
            label,
            offsetX,
            driftX
          }
          if (message.type === 'roomSoundboard' && item.clipId && !mutedSoundboardIdsRef.current.includes(item.playerId)) {
            const audioUrl = `${apiBaseUrl}/api/soundboard/${item.clipId}/audio`
            const clipMeta = soundboardClipsRef.current.find((clip) => clip.id === item.clipId)
            void playSoundboardClip(item.clipId, audioUrl, clipMeta?.volumePercent ?? 100)
          }
          setFloatingReactions((prev) => [...prev.slice(-14), reaction])
          window.setTimeout(() => {
            setFloatingReactions((prev) => prev.filter((r) => r.id !== reaction.id))
          }, 2750)
        } else if (message.type === 'turnTimeout') {
          playTurnTimeoutSound()
        } else if (message.type === 'actionRejected') {
          const code = message.payload?.code
          if (code === 'SESSION_INVALID') {
            // saved room no longer exists: silently drop it and return to home if somehow still viewing stale room state
            clearSession()
            setRoom(null)
            setView((currentView) => (currentView === 'room' ? 'home' : currentView))
            if (!new URLSearchParams(window.location.search).get('room')?.trim()) { setInviteRoomCode(''); setJoinCode('') }
            return
          }
          setError(code === 'ROOM_FULL' ? text.errors.roomFull : code === 'ROOM_UNAVAILABLE' ? text.errors.roomUnavailable : message.payload?.message ?? text.errors.actionRejected)
        } else if (message.type === 'roomClosed' || message.type === 'roomEnded') {
          const closedCode = typeof message.payload?.joinCode === 'string' ? message.payload.joinCode : roomRef.current?.public.joinCode
          resetToHome(text.errors.roomClosed, closedCode)
        } else if (message.type === 'playerKicked') {
          resetToHome(text.errors.playerKicked, roomRef.current?.public.joinCode)
        }
      }
    }

    connect()
    const roomListTimer = window.setInterval(() => {
      if (activeWs?.readyState === WebSocket.OPEN) activeWs.send(JSON.stringify({ type: 'listRooms' }))
    }, 3000)
    return () => {
      disposed = true
      window.clearInterval(roomListTimer)
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer)
      activeWs?.close()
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
    send('createRoom', { playerName, deckCount: Number(deckCount || 0), idleTimeoutSeconds: Number(idleTimeoutSeconds || 0), loseOnLastCardTwo })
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
  const isPaused = Boolean(publicRoom?.round?.paused)
  const isLoser = publicRoom?.round?.loserPlayerId === room?.playerId
  const canStartNextRound = Boolean(isLoser || isHost)
  const inBombWindow = publicRoom?.round?.phase === 'bombWindow'
  const inInheritance = publicRoom?.round?.phase === 'inheritance'
  const bombWindowKey = inBombWindow && publicRoom?.round?.bombWindowDeadline
    ? `${publicRoom.roomId}:${publicRoom.round.roundNumber}:${publicRoom.round.bombWindowDeadline}`
    : null
  const isTurn = !isPaused && publicRoom?.round?.activePlayerId === room?.playerId && !inBombWindow && !inInheritance
  const hasSubmittedInheritance = Boolean(room?.playerId && publicRoom?.round?.inheritanceSubmittedIds?.includes(room.playerId))
  const hasPassedInheritance = Boolean(room?.playerId && publicRoom?.round?.inheritancePassedIds?.includes(room.playerId))
  const canSetorInheritance = Boolean(
    !isPaused
    && inInheritance
    && currentPlayer?.roundStatus === 'active'
    && publicRoom?.round?.leadPlayerId !== room?.playerId
    && !hasSubmittedInheritance
    && !hasPassedInheritance
  )
  const canBombNow = Boolean(!isPaused && inBombWindow && currentPlayer?.roundStatus === 'active' && publicRoom?.round?.leadPlayerId !== room?.playerId && hasBomb(room?.hand ?? []))
  const showBombPrompt = Boolean(canBombNow && bombWindowKey && declinedBombKey !== bombWindowKey)
  const canPlay = !isPaused && ((isTurn && currentPlayer?.roundStatus === 'active') || canBombNow || canSetorInheritance)
  const canQueueSkip = Boolean(
    !isPaused
    && publicRoom?.status === 'inRound'
    && currentPlayer?.roundStatus === 'active'
    && !canPlay
    && !inBombWindow
    && !inInheritance
  )
  const turnSeconds = !isPaused && publicRoom?.round?.turnDeadline ? Math.max(0, Math.ceil((publicRoom.round.turnDeadline - now) / 1000)) : null
  const inheritanceSeconds = !isPaused && publicRoom?.round?.inheritanceDeadline ? Math.max(0, Math.ceil((publicRoom.round.inheritanceDeadline - now) / 1000)) : null
  const bombWindowSeconds = !isPaused && publicRoom?.round?.bombWindowDeadline ? Math.max(0, Math.ceil((publicRoom.round.bombWindowDeadline - now) / 1000)) : null
  const currentRoundKey = publicRoom?.round ? `${publicRoom.roomId}:${publicRoom.round.roundNumber}` : null
  const isDealing = Boolean(currentRoundKey && dealingState?.key === currentRoundKey)
  const turnSplashMode = publicRoom?.round?.turnMode === 'lead' ? text.room.leadMode : text.room.respondMode
  const activeTurnSplashKey = Boolean(
    publicRoom?.status === 'inRound'
    && isTurn
    && currentPlayer?.roundStatus === 'active'
    && !isDealing
    && !isPaused
    && publicRoom.round
  )
    ? `${publicRoom!.roomId}:${publicRoom!.round!.roundNumber}:${publicRoom!.round!.playHistory.length}:${publicRoom!.round!.passedPlayerIds.length}:${publicRoom!.round!.activePlayerId ?? ''}`
    : null

  useEffect(() => {
    if (!room) {
      prevSnapshotRef.current = null
      setDealingState(null)
      setPokerFireBurst(null)
      setRoundResultModalOpen(false)
      setLeaderboardDrawerOpen(false)
      return
    }
    const pub = room.public
    const round = pub.round
    const roundKey = round ? `${pub.roomId}:${round.roundNumber}` : null
    const roundNum = round?.roundNumber ?? 0
    const history = round?.playHistory ?? []
    const latestPlay = history[history.length - 1] ?? round?.lastPlay ?? null
    const playCount = history.length
    const playedAt = latestPlay?.playedAt ?? null
    const passedCount = round?.passedPlayerIds.length ?? 0
    const playerTurnActive = round?.phase === 'playing' && round?.activePlayerId === room.playerId && pub.players.find((p) => p.playerId === room.playerId)?.roundStatus === 'active'

    let triggeredFreshDeal = false
    if (roundKey && pub.status === 'inRound' && !animatedRoundsRef.current.has(roundKey)) {
      animatedRoundsRef.current.add(roundKey)
      if (!round?.lastPlay && playCount === 0 && round?.finishedOrder.length === 0 && passedCount === 0 && room.hand.length > 0) {
        triggeredFreshDeal = true
        setSelectedCards([])
        setDealingState({ key: roundKey, cardCount: room.hand.length, openingTurn: Boolean(playerTurnActive) })
      }
    }

    const prev = prevSnapshotRef.current
    if (prev && prev.roomId === pub.roomId) {
      if (roundNum !== prev.roundNumber) {
        setSelectedCards([])
        setPokerFireBurst(null)
      } else {
        const selectableIds = new Set(room.hand.filter((card) => card.playable !== false).map((card) => card.id))
        setSelectedCards((prevSelected) => {
          const next = prevSelected.filter((id) => selectableIds.has(id))
          return next.length === prevSelected.length ? prevSelected : next
        })
      }
      let actionSoundPlayed = false
      const hasNewPlay = roundNum === prev.roundNumber
        ? playCount > prev.playCount || Boolean(playedAt && playedAt !== prev.playedAt)
        : playCount > 0
      if (hasNewPlay && latestPlay) {
        const isBomb = Boolean(latestPlay.combination.isBomb)
        const isPoker = !isBomb && latestPlay.combination.highRank === '2'
        if (isPoker) {
          const burstKey = `${latestPlay.playerId}-${latestPlay.playedAt}`
          setPokerFireBurst({ key: burstKey, cards: latestPlay.cards, playerId: latestPlay.playerId, playedAt: latestPlay.playedAt })
          window.setTimeout(() => {
            setPokerFireBurst((current) => (current?.key === burstKey ? null : current))
          }, 4200)
          playPokerFireSfx()
        }
        const isOpponentPoker = isPoker && latestPlay.playerId !== room.playerId
        if (isOpponentPoker) {
          playPokerGrandSound()
        } else if (!isPoker) {
          playCardsPlayedSound(isBomb)
        } else {
          playCardsPlayedSound(false)
        }
        actionSoundPlayed = true
      } else if (roundNum === prev.roundNumber && passedCount > prev.passedCount) {
        playPassSound()
        actionSoundPlayed = true
      }

      if (pub.status !== 'betweenRounds') {
        setRoundResultModalOpen(false)
      }
      if (pub.status === 'betweenRounds' && prev.status === 'inRound') {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'getRoomLeaderboard' }))
        }
        const delay = round?.winnerReason === 'bombed' ? 0.25 : 0
        if (round?.winnerReason === 'bombed') {
          playCardsPlayedSound(true)
        }
        const isLoser = round?.loserPlayerId === room.playerId
        const isWinner = round?.finishedOrder.includes(room.playerId) || Boolean(round?.autoWinnerIds.includes(room.playerId))
        if (isLoser || !isWinner) {
          playRoundLoseSound(delay)
        } else {
          playRoundCompleteSound(true, delay)
        }
        setRoundResultModalOpen(true)
      } else if (pub.status === 'inRound' && round?.phase === 'playing' && !triggeredFreshDeal) {
        if (playerTurnActive && !prev.canPlay) {
          playYourTurnSound(actionSoundPlayed ? 0.16 : 0)
        } else if (round.activePlayerId && round.activePlayerId !== prev.activePlayerId && round.activePlayerId !== room.playerId) {
          playOpponentTurnSound(actionSoundPlayed ? 0.14 : 0)
        }
      }
    }

    prevSnapshotRef.current = {
      roomId: pub.roomId,
      status: pub.status,
      roundNumber: roundNum,
      activePlayerId: round?.activePlayerId ?? null,
      playCount,
      playedAt,
      passedCount,
      canPlay: Boolean(playerTurnActive)
    }
  }, [room])

  useEffect(() => {
    const round = publicRoom?.round
    if (publicRoom?.status !== 'inRound' || isDealing || isPaused) return

    if (round?.phase === 'bombWindow' && bombWindowSeconds !== null && bombWindowSeconds >= 1 && bombWindowSeconds <= 3 && round.bombWindowDeadline) {
      const warnKey = `bomb:${publicRoom.roomId}:${round.roundNumber}:${round.bombWindowDeadline}:${bombWindowSeconds}`
      if (lastWarnedTurnRef.current === warnKey) return
      lastWarnedTurnRef.current = warnKey
      playTurnWarningSound(bombWindowSeconds, canBombNow)
      return
    }

    if (
      round?.phase !== 'playing' ||
      turnSeconds === null ||
      turnSeconds < 1 ||
      turnSeconds > 3 ||
      !round.turnDeadline
    ) {
      return
    }
    const warnKey = `${publicRoom.roomId}:${round.roundNumber}:${round.activePlayerId ?? ''}:${round.turnDeadline}:${turnSeconds}`
    if (lastWarnedTurnRef.current === warnKey) return
    lastWarnedTurnRef.current = warnKey
    playTurnWarningSound(turnSeconds, canPlay)
  }, [publicRoom?.roomId, publicRoom?.status, publicRoom?.round?.roundNumber, publicRoom?.round?.phase, publicRoom?.round?.activePlayerId, publicRoom?.round?.turnDeadline, publicRoom?.round?.bombWindowDeadline, isDealing, turnSeconds, bombWindowSeconds, canPlay, canBombNow])

  useEffect(() => {
    const pub = room?.public
    const round = pub?.round
    const me = pub?.players.find((player) => player.playerId === room?.playerId)
    if (!room || pub?.status !== 'inRound' || !round || me?.roundStatus !== 'active') {
      autoSkipKeyRef.current = null
      if (queuedSkip) setQueuedSkip(false)
      return
    }
    if (!queuedSkip || isDealing || isPaused) return
    if (round.phase === 'playing' && round.activePlayerId === room.playerId) {
      if (!round.lastPlay) {
        setQueuedSkip(false)
        return
      }
      const turnKey = `${pub.roomId}:${round.roundNumber}:${round.playHistory.length}:${round.passedPlayerIds.length}:${round.activePlayerId}`
      if (autoSkipKeyRef.current !== turnKey) {
        autoSkipKeyRef.current = turnKey
        setQueuedSkip(false)
        playPassSound()
        send('pass')
      }
    }
  }, [room, queuedSkip, isDealing])

  useEffect(() => {
    if (!dealingState) return
    const { cardCount, openingTurn } = dealingState
    const shuffleLeadMs = 650
    const stepMs = Math.min(48, Math.max(18, Math.floor(960 / Math.max(cardCount, 1))))
    const staggerSpanMs = Math.max(0, cardCount - 1) * stepMs
    const totalDurationMs = shuffleLeadMs + staggerSpanMs + 380

    playShuffleRiffleSound()

    const soundCount = Math.min(cardCount, 18)
    const timers: number[] = []
    for (let index = 0; index < soundCount; index += 1) {
      const delay = shuffleLeadMs + (soundCount <= 1 ? 0 : Math.round((index / (soundCount - 1)) * staggerSpanMs))
      timers.push(window.setTimeout(() => playDealSound(index), delay))
    }

    if (openingTurn) {
      timers.push(window.setTimeout(() => playYourTurnSound(), totalDurationMs + 40))
    }

    timers.push(window.setTimeout(() => setDealingState(null), totalDurationMs))
    return () => {
      for (const timerId of timers) window.clearTimeout(timerId)
    }
  }, [dealingState])

  useEffect(() => {
    if (!activeTurnSplashKey) {
      if (!isTurn || isPaused || publicRoom?.status !== 'inRound') {
        lastTurnSplashKeyRef.current = null
      }
      setTurnSplash(null)
      return
    }
    if (lastTurnSplashKeyRef.current === activeTurnSplashKey) return
    lastTurnSplashKeyRef.current = activeTurnSplashKey
    setTurnSplash({ key: activeTurnSplashKey, mode: turnSplashMode })
    const timerId = window.setTimeout(() => {
      setTurnSplash((current) => (current?.key === activeTurnSplashKey ? null : current))
    }, 1550)
    return () => window.clearTimeout(timerId)
  }, [activeTurnSplashKey, isTurn, isPaused, publicRoom?.status, turnSplashMode])

  function handleToggleMutePlayerSoundboard(targetPlayerId: string) {
    setMutedSoundboardIds(toggleMutedSoundboardPlayer(targetPlayerId))
  }

  function toggleSound() {
    const nextMuted = !soundMuted
    setSoundMuted(nextMuted)
    setSoundMutedState(nextMuted)
  }

  function changeSoundVolume(nextPercent: number) {
    setSoundVolume(nextPercent)
    setSoundVolumeState(nextPercent)
    if (nextPercent > 0 && soundMuted) {
      setSoundMuted(false)
      setSoundMutedState(false)
    }
  }

  function toggleBgm() {
    const nextEnabled = !bgmEnabled
    setBacksoundEnabled(nextEnabled)
    setBgmEnabledState(nextEnabled)
  }

  function changeBgmVolume(nextPercent: number) {
    setBacksoundVolume(nextPercent)
    setBgmVolumeState(nextPercent)
    if (nextPercent > 0 && !bgmEnabled) {
      setBacksoundEnabled(true)
      setBgmEnabledState(true)
    }
  }

  async function handleClipVolumeChange(clipId: string, nextPercent: number) {
    const clamped = setClipVolume(clipId, nextPercent)
    setClipVolumes((prev) => ({ ...prev, [clipId]: clamped }))
    setSoundboardClips((prev) => prev.map((clip) => (clip.id === clipId ? { ...clip, volumePercent: clamped } : clip)))
    try {
      await fetch(`${apiBaseUrl}/api/soundboard/${clipId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ volumePercent: clamped })
      })
    } catch {
      // ignore network error; local storage volume still applies
    }
  }

  async function handleDeleteSoundboardItem(clipId: string) {
    try {
      const response = await fetch(`${apiBaseUrl}/api/soundboard/${clipId}`, { method: 'DELETE' })
      if (response.ok) {
        setSoundboardClips((prev) => prev.filter((item) => item.id !== clipId))
      }
    } catch {
      // ignore network error
    }
  }

  if (view === 'soundboard') {
    return (
      <SoundboardUploadPage
        apiBaseUrl={apiBaseUrl}
        clips={soundboardClips}
        clipVolumes={clipVolumes}
        hasActiveRoom={Boolean(publicRoom && room)}
        onBack={() => setView(publicRoom && room ? 'room' : 'home')}
        onUploaded={(clip) => {
          if (typeof clip.volumePercent === 'number') {
            setClipVolume(clip.id, clip.volumePercent)
            setClipVolumes((prev) => ({ ...prev, [clip.id]: clip.volumePercent! }))
          }
          setSoundboardClips((prev) => [clip, ...prev.filter((item) => item.id !== clip.id)])
        }}
        onDeleted={(clipId) => setSoundboardClips((prev) => prev.filter((item) => item.id !== clipId))}
        onChangeClipVolume={(clipId, vol) => void handleClipVolumeChange(clipId, vol)}
      />
    )
  }

  if (view === 'home') {
    return (
      <main className="shell home-shell">
        <section className="hero">
          <p className="eyebrow">{text.home.eyebrow}</p>
          <h1>Poker<span>an</span></h1>
          <div className="hero-actions">
            <button type="button" className="ghost-button" onClick={() => setView('soundboard')}>{text.room.uploadSoundboardButton}</button>
            <button type="button" className="ghost-button" onClick={() => setSettingsOpen(true)}>{text.room.settingsButton}</button>
          </div>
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
                <label>{text.home.idleTimeout}<input type="number" min={3} max={300} value={idleTimeoutSeconds} onChange={(event) => setIdleTimeoutSeconds(event.target.value)} /></label>
              </div>
              <label className="checkbox"><input type="checkbox" checked={loseOnLastCardTwo} onChange={(event) => setLoseOnLastCardTwo(event.target.checked)} /> {text.home.loseOnLastCardTwo}</label>
              <button className="primary-button" onClick={createRoom}>{text.home.createButton}</button>
            </>
          ) : (
            <section className="room-list-panel">
              {inviteRoomCode && <div className="invite-notice"><span>{text.home.inviteRoom}: <strong>{inviteRoomCode}</strong></span><button className="primary-button" disabled={!playerName.trim()} onClick={() => joinRoom(inviteRoomCode)}>{text.home.enterRoom}</button></div>}
              <div className="room-list-heading"><span className="eyebrow">{text.home.onlineRoomsTab}</span><button className="ghost-button" onClick={() => send('listRooms')}>{text.home.refreshRooms}</button></div>
              {rooms.length === 0 ? <p className="muted">{text.home.noRooms}</p> : <div className="room-list">{rooms.map((onlineRoom) => <article className="room-list-item" key={onlineRoom.roomId}><div><strong>{onlineRoom.displayName}</strong><p>{text.home.roomPlayers(onlineRoom.onlinePlayers)} · {onlineRoom.deckCount} deck</p></div><button className="primary-button" disabled={!playerName.trim()} onClick={() => joinRoom(onlineRoom.joinCode)}>{text.home.enterRoom}</button></article>)}</div>}
            </section>
          )}
          <p className={connected ? 'connection online' : 'connection'}>{connected ? text.home.connected : text.home.connecting}</p>
          {error && <p className="error">{error}</p>}
        </section>
        {settingsOpen && (
          <SettingsModal
            muted={soundMuted}
            volume={soundVolume}
            bgmEnabled={bgmEnabled}
            bgmVolume={bgmVolume}
            onToggleMuted={toggleSound}
            onChangeVolume={changeSoundVolume}
            onToggleBgm={toggleBgm}
            onChangeBgmVolume={changeBgmVolume}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </main>
    )
  }

  if (!publicRoom || !room) return null

  const isInRound = publicRoom.status === 'inRound' && Boolean(publicRoom.round)

  return (
    <main className={`shell room-shell ${isInRound ? 'in-round' : ''}`}>
      <header className="topbar">
        <div>
          <p className="eyebrow">{text.room.eyebrow}</p>
          <h2>{publicRoom.displayName}</h2>
          <div className="room-submeta">
            <span className="room-code">{text.room.code(publicRoom.joinCode)}</span>
            {currentPlayer && (
              <button
                type="button"
                className="room-name-chip"
                onClick={() => setSettingsOpen(true)}
                title={text.room.editNameHint}
              >
                <span>✎ {currentPlayer.displayName}</span>
              </button>
            )}
          </div>
        </div>
        <div className="top-actions">
          <span className={connected ? 'status-pill online' : 'status-pill'}>{connected ? text.room.online : text.room.offline}</span>
          <button className="ghost-button" onClick={() => setView('soundboard')}>{text.room.uploadSoundboardButton}</button>
          <button className="ghost-button" onClick={() => setSettingsOpen(true)}>{text.room.settingsButton}</button>
          <button className="ghost-button" onClick={copyInviteLink}>{inviteCopied ? text.room.inviteCopied : text.room.shareInvite}</button>
          <button className="ghost-button" aria-expanded={leaderboardDrawerOpen} onClick={() => { send('getRoomLeaderboard'); setLeaderboardDrawerOpen(true) }}>{text.room.leaderboardButton}</button>
          {isHost && publicRoom.status === 'inRound' && (
            <button
              className={`ghost-button ${isPaused ? 'pause-active-btn' : ''}`}
              onClick={() => send(isPaused ? 'resumeGame' : 'pauseGame')}
            >
              {isPaused ? text.room.resumeGameButton : text.room.pauseGameButton}
            </button>
          )}
          {isHost && publicRoom.status === 'inRound' && (
            <button className="ghost-button restart-button" onClick={() => send('restartRound')} title={text.room.restartRoundHint}>{text.room.restartRoundButton}</button>
          )}
          {isHost && <button className="danger-button" onClick={() => send('closeRoom')}>{text.room.closeButton}</button>}
        </div>
      </header>
      {error && <div className="error-banner">{error}</div>}
      {publicRoom.status === 'lobby' && (
        <Lobby
          room={publicRoom}
          isHost={isHost}
          currentPlayerId={room.playerId}
          mutedSoundboardIds={mutedSoundboardIds}
          onToggleMuteSoundboard={handleToggleMutePlayerSoundboard}
          onStart={() => send('startRound')}
          onKickPlayer={(targetPlayerId) => send('kickPlayer', { targetPlayerId })}
        />
      )}
      {publicRoom.status === 'betweenRounds' && (
        <BetweenRounds
          room={publicRoom}
          isHost={isHost}
          currentPlayerId={room.playerId}
          canStartNext={canStartNextRound}
          mutedSoundboardIds={mutedSoundboardIds}
          onToggleMuteSoundboard={handleToggleMutePlayerSoundboard}
          onStart={() => send('startRound')}
          onKickPlayer={(targetPlayerId) => send('kickPlayer', { targetPlayerId })}
          leaderboard={leaderboard}
        />
      )}
      {publicRoom.status === 'inRound' && publicRoom.round && (
        <GameTable
          room={publicRoom}
          privateState={room}
          isHost={isHost}
          selectedCards={selectedCards}
          setSelectedCards={setSelectedCards}
          canPlay={canPlay}
          canQueueSkip={canQueueSkip}
          queuedSkip={queuedSkip}
          isTurn={isTurn}
          isDealing={isDealing}
          inBombWindow={Boolean(inBombWindow)}
          inInheritance={Boolean(inInheritance)}
          canSetorInheritance={canSetorInheritance}
          hasPassedInheritance={hasPassedInheritance}
          canBombNow={canBombNow}
          turnSeconds={turnSeconds}
          inheritanceSeconds={inheritanceSeconds}
          bombWindowSeconds={bombWindowSeconds}
          floatingReactions={floatingReactions}
          pokerFireBurst={pokerFireBurst}
          soundboardClips={soundboardClips}
          clipVolumes={clipVolumes}
          mutedSoundboardIds={mutedSoundboardIds}
          isPaused={isPaused}
          onToggleMuteSoundboard={handleToggleMutePlayerSoundboard}
          onPauseResume={() => send(isPaused ? 'resumeGame' : 'pauseGame')}
          onSendEmote={(emote) => send('sendEmote', { emote })}
          onPlaySoundboard={(clipId, clipName) => send('playSoundboard', { clipId, clipName })}
          onChangeClipVolume={(clipId, vol) => void handleClipVolumeChange(clipId, vol)}
          onDeleteSoundboard={(clipId) => void handleDeleteSoundboardItem(clipId)}
          onOpenSoundboardUpload={() => setView('soundboard')}
          onKickPlayer={(targetPlayerId) => send('kickPlayer', { targetPlayerId })}
          onToggleQueueSkip={() => {
            setQueuedSkip((prev) => {
              const next = !prev
              if (next) setSelectedCards([])
              return next
            })
          }}
          onClearQueuedSkip={() => setQueuedSkip(false)}
          onPlay={() => { setQueuedSkip(false); send('playCards', { cardIds: selectedCards }); setSelectedCards([]) }}
          onPass={() => { setQueuedSkip(false); send('pass') }}
        />
      )}
      {publicRoom.status === 'betweenRounds' && roundResultModalOpen && publicRoom.round && (
        <RoundResultModal
          room={publicRoom}
          currentPlayerId={room.playerId}
          canStartNext={canStartNextRound}
          onClose={() => setRoundResultModalOpen(false)}
          onStartNext={() => { setRoundResultModalOpen(false); send('startRound') }}
        />
      )}
      {leaderboardDrawerOpen && (
        <LeaderboardDrawer
          roomName={publicRoom.displayName}
          leaderboard={leaderboard}
          onRefresh={() => send('getRoomLeaderboard')}
          onClose={() => setLeaderboardDrawerOpen(false)}
        />
      )}
      {settingsOpen && (
        <SettingsModal
          muted={soundMuted}
          volume={soundVolume}
          bgmEnabled={bgmEnabled}
          bgmVolume={bgmVolume}
          currentPlayerName={currentPlayer?.displayName}
          onRenamePlayer={(nextName) => send('renamePlayer', { name: nextName })}
          onToggleMuted={toggleSound}
          onChangeVolume={changeSoundVolume}
          onToggleBgm={toggleBgm}
          onChangeBgmVolume={changeBgmVolume}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {showBombPrompt && publicRoom.round?.lastPlay && (
        <BombPromptModal
          playedBy={publicRoom.players.find((p) => p.playerId === publicRoom.round?.lastPlay?.playerId)?.displayName ?? 'Pemain'}
          cards={publicRoom.round.lastPlay.cards}
          secondsLeft={bombWindowSeconds}
          onAccept={() => {
            if (bombWindowKey) setDeclinedBombKey(bombWindowKey)
            const firstBomb = findFirstBombIds(room.hand)
            if (firstBomb.length) setSelectedCards(firstBomb)
            send('claimBomb')
          }}
          onDecline={() => {
            if (bombWindowKey) setDeclinedBombKey(bombWindowKey)
          }}
        />
      )}
      {isInRound && pokerFireBurst && (
        <ScreenFireOverlay
          fireKey={pokerFireBurst.key}
          onDone={() => {
            const doneKey = pokerFireBurst.key
            setPokerFireBurst((current) => (current?.key === doneKey ? null : current))
          }}
        />
      )}
      {isInRound && turnSplash && (
        <div className="your-turn-screen-overlay" key={turnSplash.key} aria-hidden="true">
          <div className="your-turn-screen-card">
            <span className="your-turn-screen-kicker">{publicRoom.displayName}</span>
            <strong>{text.room.yourTurnCallout}</strong>
            <span className="your-turn-screen-mode">{turnSplash.mode}</span>
          </div>
        </div>
      )}
      {isInRound && currentPlayer?.afk && currentPlayer.roundStatus === 'active' && !isPaused && (
        <div className="afk-confirm-overlay" role="dialog" aria-modal="true" aria-labelledby="afk-confirm-title">
          <div className="panel afk-confirm-card">
            <span className="afk-blink-badge">
              <span className="afk-blink-dot" aria-hidden="true" />
              {text.room.afkOverlayKicker}
            </span>
            <h2 id="afk-confirm-title">{text.room.afkOverlayTitle}</h2>
            <p className="muted">{text.room.afkOverlayDesc}</p>
            <button type="button" className="primary-button afk-resume-btn" onClick={() => send('cancelAfk')}>
              {text.room.cancelAfkButton}
            </button>
          </div>
        </div>
      )}
    </main>
  )
}

function SpeakerIcon({ muted = false }: { muted?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
      {muted ? (
        <>
          <line x1="22" y1="9" x2="16" y2="15" />
          <line x1="16" y1="9" x2="22" y2="15" />
        </>
      ) : (
        <>
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </>
      )}
    </svg>
  )
}

function Lobby({
  room,
  isHost,
  currentPlayerId,
  mutedSoundboardIds,
  onToggleMuteSoundboard,
  onStart,
  onKickPlayer
}: {
  room: PublicRoomState
  isHost: boolean
  currentPlayerId: string
  mutedSoundboardIds: string[]
  onToggleMuteSoundboard: (playerId: string) => void
  onStart: () => void
  onKickPlayer: (playerId: string) => void
}) {
  return (
    <section className="lobby-layout">
      <div className="panel welcome-card">
        <p className="eyebrow">{text.room.lobbyEyebrow}</p>
        <h1>{text.room.lobbyTitle}</h1>
        <p>{text.room.lobbyDescription}</p>
        {isHost && <button className="primary-button" onClick={onStart}>{text.room.shuffleStart}</button>}
      </div>
      <SeatGrid room={room} canKick={isHost} currentPlayerId={currentPlayerId} mutedSoundboardIds={mutedSoundboardIds} onToggleMuteSoundboard={onToggleMuteSoundboard} onKickPlayer={onKickPlayer} />
    </section>
  )
}

function BetweenRounds({
  room,
  isHost,
  currentPlayerId,
  canStartNext,
  mutedSoundboardIds,
  onToggleMuteSoundboard,
  onStart,
  onKickPlayer,
  leaderboard
}: {
  room: PublicRoomState
  isHost: boolean
  currentPlayerId: string
  canStartNext: boolean
  mutedSoundboardIds: string[]
  onToggleMuteSoundboard: (playerId: string) => void
  onStart: () => void
  onKickPlayer: (playerId: string) => void
  leaderboard: LeaderboardEntry[]
}) {
  const round = room.round
  const winnerIds = [...(round?.autoWinnerIds ?? []), ...(round?.finishedOrder ?? [])]
  const winnerNames = winnerIds
    .map((id) => room.players.find((p) => p.playerId === id)?.displayName)
    .filter((name): name is string => Boolean(name))
  const loserName = room.players.find((p) => p.playerId === round?.loserPlayerId)?.displayName
  const bombPlay = round?.playHistory?.find((entry) => entry.combination.isBomb || entry.bombedPlayerId)
  const bomberName = room.players.find((p) => p.playerId === bombPlay?.playerId)?.displayName ?? 'Pemain'
  const resultNotice = loserName
    ? round?.winnerReason === 'bombed'
      ? text.room.roundBombedResult(loserName, bomberName)
      : round?.winnerReason === 'last-card-two'
        ? text.room.roundLastTwoResult(loserName)
        : text.room.roundLoserResult(loserName)
    : null
  return (
    <section className="lobby-layout">
      <div className="panel welcome-card">
        <p className="eyebrow">{text.room.roundCompleteEyebrow}</p>
        <h1>{text.room.roundCompleteTitle}</h1>
        {winnerNames.length > 0 && (
          <p className="round-result-note winner">
            <CrownIcon /> <span>{text.room.winnerRound(winnerNames.join(', '))}</span>
          </p>
        )}
        {resultNotice && <p className={`round-result-note ${round?.winnerReason === 'bombed' ? 'bombed' : ''}`}>{resultNotice}</p>}
        <p>{text.room.roundCompleteDescription}</p>
        {canStartNext ? <button className="primary-button" onClick={onStart}>{text.room.nextRoundButton}</button> : <p className="muted">{text.room.waitingHostRestart}</p>}
      </div>
      <div className="panel">
        <h3>{text.room.leaderboardTitle}</h3>
        {leaderboard.length ? <Leaderboard rows={leaderboard} /> : <p className="muted">{text.room.leaderboardEmpty}</p>}
        <p className="eyebrow between-players-heading">{text.room.players}</p>
        <SeatGrid room={room} canKick={isHost} currentPlayerId={currentPlayerId} mutedSoundboardIds={mutedSoundboardIds} onToggleMuteSoundboard={onToggleMuteSoundboard} onKickPlayer={onKickPlayer} />
      </div>
    </section>
  )
}

function RoundResultModal({ room, currentPlayerId, canStartNext, onClose, onStartNext }: { room: PublicRoomState; currentPlayerId: string; canStartNext: boolean; onClose: () => void; onStartNext: () => void }) {
  const round = room.round
  if (!round) return null
  const loser = room.players.find((p) => p.playerId === round.loserPlayerId)
  const isSelfLoser = round.loserPlayerId === currentPlayerId
  const loserName = loser?.displayName ?? 'Pemain'
  const bombPlay = round.playHistory?.find((entry) => entry.combination.isBomb || entry.bombedPlayerId)
  const bomberName = room.players.find((p) => p.playerId === bombPlay?.playerId)?.displayName ?? 'Pemain'
  const winnerIds = [...(round.autoWinnerIds ?? []), ...(round.finishedOrder ?? [])]
  const winnerNames = winnerIds
    .map((id) => room.players.find((p) => p.playerId === id)?.displayName)
    .filter((name): name is string => Boolean(name))

  const reasonText = round.winnerReason === 'bombed'
    ? text.room.roundBombedResult(loserName, bomberName)
    : round.winnerReason === 'last-card-two'
      ? text.room.roundLastTwoResult(loserName)
      : text.room.roundLastCardReason

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal-card" role="dialog" aria-modal="true" aria-labelledby="round-loser-title" onClick={(event) => event.stopPropagation()}>
        <p className="eyebrow">{text.room.roundLoserModalEyebrow(round.roundNumber)}</p>
        <div className="modal-loser-badge" aria-hidden="true">✕</div>
        <h2 id="round-loser-title">{isSelfLoser ? text.room.youLostHeadline : text.room.playerLostHeadline(loserName)}</h2>
        <p className="modal-reason">{reasonText}</p>
        {winnerNames.length > 0 && (
          <div className="round-result-note winner modal-winners">
            <CrownIcon /> <span>{text.room.winnerRound(winnerNames.join(', '))}</span>
          </div>
        )}
        <div className="modal-actions">
          <button className="primary-button" onClick={onClose}>{text.room.toLeaderboardButton}</button>
          {canStartNext && <button className="ghost-button" onClick={onStartNext}>{text.room.nextRoundButton}</button>}
        </div>
      </div>
    </div>
  )
}

function MarqueeName({ text: name }: { text: string }) {
  const wrapRef = useRef<HTMLSpanElement | null>(null)
  const textRef = useRef<HTMLSpanElement | null>(null)
  const [marquee, setMarquee] = useState<{ active: boolean; shiftPx: number; durationSec: number }>({
    active: false,
    shiftPx: 0,
    durationSec: 6
  })

  useEffect(() => {
    const wrap = wrapRef.current
    const textEl = textRef.current
    if (!wrap || !textEl) return

    const measure = () => {
      const containerWidth = wrap.clientWidth
      const textWidth = textEl.scrollWidth
      const active = containerWidth > 0 && textWidth > containerWidth + 1
      if (!active) {
        setMarquee((prev) => (prev.active ? { active: false, shiftPx: 0, durationSec: 6 } : prev))
        return
      }
      const gapPx = 28
      const shiftPx = textWidth + gapPx
      const durationSec = Math.max(5.5, Number((shiftPx / 34).toFixed(2)))
      setMarquee((prev) => (
        prev.active && prev.shiftPx === shiftPx && prev.durationSec === durationSec
          ? prev
          : { active: true, shiftPx, durationSec }
      ))
    }

    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [name])

  const style = marquee.active
    ? ({
        '--marquee-shift': `-${marquee.shiftPx}px`,
        '--marquee-duration': `${marquee.durationSec}s`
      } as CSSProperties)
    : undefined

  return (
    <span ref={wrapRef} className={`seat-name-wrap ${marquee.active ? 'is-marquee' : ''}`} title={name}>
      <span className="seat-name-track" style={style}>
        <span ref={textRef} className="seat-name-text">{name}</span>
        {marquee.active && <span className="seat-name-text" aria-hidden="true">{name}</span>}
      </span>
    </span>
  )
}

function SeatGrid({
  room,
  canKick = false,
  currentPlayerId,
  mutedSoundboardIds = [],
  onToggleMuteSoundboard,
  onKickPlayer
}: {
  room: PublicRoomState
  canKick?: boolean
  currentPlayerId?: string
  mutedSoundboardIds?: string[]
  onToggleMuteSoundboard?: (playerId: string) => void
  onKickPlayer?: (playerId: string) => void
}) {
  const [confirmKickId, setConfirmKickId] = useState<string | null>(null)
  const inRound = room.status === 'inRound'
  const activePlayerId = inRound ? room.round?.activePlayerId : null
  const winners = [...(room.round?.autoWinnerIds ?? []), ...(room.round?.finishedOrder ?? [])]

  useEffect(() => {
    if (!confirmKickId) return
    const timer = window.setTimeout(() => setConfirmKickId(null), 3500)
    return () => window.clearTimeout(timer)
  }, [confirmKickId])

  return (
    <div className="seat-grid">
      {room.players.map((player) => {
        const isCurrentTurn = activePlayerId === player.playerId
        const isWinner = inRound && (player.roundStatus === 'finished' || player.roundStatus === 'autoWinner')
        const place = isWinner ? winners.indexOf(player.playerId) + 1 : 0
        const canKickTarget = Boolean(canKick && onKickPlayer && player.playerId !== currentPlayerId)
        const isSelf = player.playerId === currentPlayerId
        const isSoundMutedByMe = mutedSoundboardIds.includes(player.playerId)
        const isAfk = inRound && Boolean(player.afk) && !isWinner && player.roundStatus === 'active'
        const isConfirmingKick = confirmKickId === player.playerId
        const statusLabel = isAfk
          ? text.room.afkStatus
          : inRound && player.roundStatus === 'autoWinner'
            ? text.room.autoWin
            : inRound && player.roundStatus === 'finished'
              ? text.room.finished
              : inRound && player.roundStatus === 'waiting'
                ? text.room.waitingStatus
                : player.isHost
                  ? text.room.host
                  : player.online
                    ? text.room.online
                    : text.room.offline
        return (
          <article className={`seat-card ${player.isHost ? 'host' : ''} ${isCurrentTurn ? 'active-turn' : ''} ${isWinner ? 'winner' : ''} ${isAfk ? 'afk' : ''}`} key={player.playerId}>
            <div className="seat-number">{player.seatCode}</div>
            <div className="seat-info">
              <strong>
                {isWinner && <CrownIcon />}
                <MarqueeName text={player.displayName} />
              </strong>
              <p className="seat-status-line">
                {isAfk && <span className="seat-afk-badge">{text.room.afkBadge}</span>}
                <span>{statusLabel}</span>
              </p>
            </div>
            <div className="seat-meta">
              <span className="seat-meta-main">
                {inRound && (
                  isWinner
                    ? <span className="seat-winner-badge"><CrownIcon /> {place > 0 ? `#${place}` : text.room.finished}</span>
                    : <span className="seat-cards">{text.room.cardCount(player.cardCount)}</span>
                )}
                <span className={!player.online ? 'dot' : isAfk ? 'dot afk' : 'dot online'} />
              </span>
              {((!isSelf && Boolean(onToggleMuteSoundboard)) || canKickTarget) && (
                <span className="seat-meta-actions">
                  {!isSelf && onToggleMuteSoundboard && (
                    <button
                      type="button"
                      className={`seat-sound-btn ${isSoundMutedByMe ? 'muted' : ''}`}
                      title={isSoundMutedByMe ? text.room.unmutePlayerSoundTitle(player.displayName) : text.room.mutePlayerSoundTitle(player.displayName)}
                      aria-label={isSoundMutedByMe ? text.room.unmutePlayerSoundTitle(player.displayName) : text.room.mutePlayerSoundTitle(player.displayName)}
                      aria-pressed={isSoundMutedByMe}
                      onClick={() => onToggleMuteSoundboard(player.playerId)}
                    >
                      <SpeakerIcon muted={isSoundMutedByMe} />
                    </button>
                  )}
                  {canKickTarget && (
                    <button
                      type="button"
                      className={`seat-kick-btn ${isConfirmingKick ? 'confirm' : ''}`}
                      title={text.room.kickPlayerTitle(player.displayName)}
                      onClick={() => {
                        if (isConfirmingKick) {
                          setConfirmKickId(null)
                          onKickPlayer?.(player.playerId)
                        } else {
                          setConfirmKickId(player.playerId)
                        }
                      }}
                    >
                      {isConfirmingKick ? text.room.kickConfirmButton : text.room.kickButton}
                    </button>
                  )}
                </span>
              )}
            </div>
          </article>
        )
      })}
    </div>
  )
}

function GameTable({ room, privateState, isHost, selectedCards, setSelectedCards, canPlay, canQueueSkip, queuedSkip, isTurn, isDealing, inBombWindow, inInheritance, canSetorInheritance, hasPassedInheritance, canBombNow, turnSeconds, inheritanceSeconds, bombWindowSeconds, floatingReactions, pokerFireBurst, soundboardClips, clipVolumes, mutedSoundboardIds, isPaused, onToggleMuteSoundboard, onPauseResume, onSendEmote, onPlaySoundboard, onChangeClipVolume, onDeleteSoundboard, onOpenSoundboardUpload, onKickPlayer, onToggleQueueSkip, onClearQueuedSkip, onPlay, onPass }: { room: PublicRoomState; privateState: PrivateRoomState; isHost: boolean; selectedCards: string[]; setSelectedCards: (value: string[]) => void; canPlay: boolean; canQueueSkip: boolean; queuedSkip: boolean; isTurn: boolean; isDealing: boolean; inBombWindow: boolean; inInheritance: boolean; canSetorInheritance: boolean; hasPassedInheritance: boolean; canBombNow: boolean; turnSeconds: number | null; inheritanceSeconds: number | null; bombWindowSeconds: number | null; floatingReactions: FloatingReaction[]; pokerFireBurst: { key: string; cards: Card[]; playerId: string; playedAt: number } | null; soundboardClips: SoundboardClip[]; clipVolumes: Record<string, number>; mutedSoundboardIds: string[]; isPaused: boolean; onToggleMuteSoundboard: (playerId: string) => void; onPauseResume: () => void; onSendEmote: (emote: string) => void; onPlaySoundboard: (clipId: string, clipName: string) => void; onChangeClipVolume: (clipId: string, volumePercent: number) => void; onDeleteSoundboard: (clipId: string) => void; onOpenSoundboardUpload: () => void; onKickPlayer: (playerId: string) => void; onToggleQueueSkip: () => void; onClearQueuedSkip: () => void; onPlay: () => void; onPass: () => void }) {
  const play = room.round?.lastPlay
  const history = room.round?.playHistory ?? []
  const playerNames = useMemo(
    () => new Map(room.players.map((player) => [player.playerId, player.displayName])),
    [room.players]
  )
  const activePlayer = playerNames.get(room.round?.activePlayerId ?? '') ?? '-'
  const turnMode = room.round?.turnMode === 'lead' ? text.room.leadMode : text.room.respondMode
  const selected = useMemo(() => new Set(selectedCards), [selectedCards])
  const [customOrder, setCustomOrder] = useState<string[]>([])
  const [handMode, setHandMode] = useState<'auto' | 'pinned' | 'hidden'>('auto')
  const [showPlayersPanel, setShowPlayersPanel] = useState(true)
  const [showHistoryPanel, setShowHistoryPanel] = useState(true)
  const [showReactionsPanel, setShowReactionsPanel] = useState(true)
  const [manageSoundboard, setManageSoundboard] = useState(false)
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null)
  const [dragOverCardId, setDragOverCardId] = useState<string | null>(null)
  const lastHoveredCardIdRef = useRef<string | null>(null)
  const tableAreaRef = useRef<HTMLElement | null>(null)
  const [tableAreaWidth, setTableAreaWidth] = useState(0)

  useEffect(() => {
    const el = tableAreaRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const updateWidth = () => setTableAreaWidth(el.clientWidth)
    updateWidth()
    const observer = new ResizeObserver(updateWidth)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    setCustomOrder([])
    setDraggedCardId(null)
    setDragOverCardId(null)
  }, [room.roomId, room.round?.roundNumber])

  const hand = useMemo(() => {
    const sortedDefault = sortHand(privateState.hand)
    if (customOrder.length === 0) return sortedDefault
    const byId = new Map(sortedDefault.map((card) => [card.id, card]))
    const ordered: Card[] = []
    const seen = new Set<string>()
    for (const id of customOrder) {
      const card = byId.get(id)
      if (card) {
        ordered.push(card)
        seen.add(id)
      }
    }
    for (const card of sortedDefault) {
      if (!seen.has(card.id)) ordered.push(card)
    }
    return ordered
  }, [privateState.hand, customOrder])

  const isRespondingToOpponent = canPlay && (room.round?.turnMode === 'respond' || inInheritance) && Boolean(play) && play!.playerId !== privateState.playerId
  const beatingCardIds = useMemo(
    () => (isRespondingToOpponent && play ? getBeatingCardIds(hand, play.combination) : null),
    [isRespondingToOpponent, hand, play]
  )
  const dealStepMs = useMemo(() => Math.min(48, Math.max(18, Math.floor(960 / Math.max(hand.length, 1)))), [hand.length])

  function toggleCard(cardId: string) {
    playCardSelectSound()
    if (selected.has(cardId)) {
      setSelectedCards(selectedCards.filter((id) => id !== cardId))
    } else {
      onClearQueuedSkip()
      setSelectedCards([...selectedCards, cardId])
    }
  }

  function reorderCard(sourceId: string, targetId: string) {
    const ids = hand.map((card) => card.id)
    const fromIndex = ids.indexOf(sourceId)
    const toIndex = ids.indexOf(targetId)
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return
    const next = [...ids]
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    setCustomOrder(next)
    playCardSelectSound()
  }

  const isBombRespond = Boolean(play?.combination.highRank === '2' && (inBombWindow || (isTurn && room.round?.turnMode === 'respond')))
  const selfPlayer = room.players.find((p) => p.playerId === privateState.playerId)
  const isPlayerTurn = Boolean(isTurn && selfPlayer?.roundStatus === 'active' && !inBombWindow && !inInheritance)
  const hasRightColumn = showHistoryPanel || showReactionsPanel
  const layoutClass = `game-layout ${!showPlayersPanel ? 'no-left' : ''} ${!hasRightColumn ? 'no-right' : ''}`
  const cardWidth = 78
  const preferredOverlap = hand.length <= 8 ? -10 : hand.length <= 15 ? -20 : hand.length <= 22 ? -30 : -35
  const horizontalTrackWidth = tableAreaWidth > 0 ? Math.max(240, tableAreaWidth - 68) : 640
  const maxStepToFit = hand.length > 1
    ? Math.floor((horizontalTrackWidth - cardWidth) / (hand.length - 1))
    : cardWidth
  const isWrappedMultiDeck = hand.length > 30 || (tableAreaWidth > 0 && hand.length > 1 && maxStepToFit < 18)
  const effectiveStep = isWrappedMultiDeck
    ? 40
    : Math.max(18, Math.min(cardWidth + preferredOverlap, maxStepToFit))
  const fanOverlap = `-${cardWidth - effectiveStep}px`
  const maxFanAngle = isWrappedMultiDeck ? 0 : Math.min(6.5, Math.max(2.0, hand.length * 0.24))

  return (
    <section className={layoutClass}>
      {showPlayersPanel && (
        <aside className="panel side-panel">
          <div className="side-heading">
            <span className="eyebrow">{text.room.players}</span>
            <div className="panel-heading-actions">
              <span>{room.round?.roundNumber ? text.room.round(room.round.roundNumber) : ''}</span>
              <button type="button" className="panel-toggle-btn" onClick={() => setShowPlayersPanel(false)} title={text.room.hidePanel} aria-label={text.room.hidePanel}>✕</button>
            </div>
          </div>
          <SeatGrid room={room} canKick={isHost} currentPlayerId={privateState.playerId} mutedSoundboardIds={mutedSoundboardIds} onToggleMuteSoundboard={onToggleMuteSoundboard} onKickPlayer={onKickPlayer} />
          <div className="rule-note">{text.room.ruleNote}</div>
        </aside>
      )}
      <section className={`table-area hand-mode-${handMode}`} ref={tableAreaRef}>
        <div className={`felt ${isDealing ? 'is-dealing' : ''} ${!showPlayersPanel && !hasRightColumn ? 'expanded' : ''} ${isPlayerTurn ? 'your-turn' : ''} ${isPaused ? 'is-paused' : ''} ${(play?.combination.highRank === '2' || Boolean(pokerFireBurst)) ? 'poker-active' : ''}`}>
          <div className="table-status">
            <span className={isPaused ? 'turn-badge paused' : inBombWindow ? 'turn-badge bomb-window' : inInheritance ? 'turn-badge inheritance' : isTurn ? 'turn-badge active' : 'turn-badge'}>
              {isPaused
                ? text.room.pausedBannerTitle
                : inBombWindow
                  ? text.room.bombWindowStatus(playerNames.get(play?.playerId ?? '') ?? 'Pemain')
                  : inInheritance
                    ? text.room.inheritanceStatus(playerNames.get(play?.playerId ?? room.round?.leadPlayerId ?? '') ?? 'Pemain')
                    : `${text.room.currentTurn(activePlayer, turnMode)}${isTurn ? ` — ${text.room.turnYou}` : ''}`}
            </span>
            {(!showPlayersPanel || !showHistoryPanel || !showReactionsPanel) && (
              <div className="collapsed-panel-bar">
                {!showPlayersPanel && (
                  <button type="button" className="ghost-button panel-restore-btn" onClick={() => setShowPlayersPanel(true)}>
                    {text.room.showPlayersButton(room.players.length)}
                  </button>
                )}
                {!showHistoryPanel && (
                  <button type="button" className="ghost-button panel-restore-btn" onClick={() => setShowHistoryPanel(true)}>
                    {text.room.showHistoryButton(history.length)}
                  </button>
                )}
                {!showReactionsPanel && (
                  <button type="button" className="ghost-button panel-restore-btn" onClick={() => setShowReactionsPanel(true)}>
                    {text.room.showReactionsButton}
                  </button>
                )}
              </div>
            )}
            <div className="table-timers">
              {isPaused && <span className="timer paused">{text.room.pausedBadge}</span>}
              {bombWindowSeconds !== null && (
                <span className={bombWindowSeconds <= 2 ? 'timer urgent' : 'timer bomb-window'}>
                  {text.room.bombWindowTimer(bombWindowSeconds)}
                </span>
              )}
              {inheritanceSeconds !== null && <span className="timer inheritance">{text.room.inheritanceTimer(inheritanceSeconds)}</span>}
              {turnSeconds !== null && <span className={turnSeconds <= 3 ? 'timer urgent' : 'timer'}>{text.room.idleTimer(turnSeconds)}</span>}
            </div>
          </div>
          <div className="floating-layer" aria-hidden="true">
            {floatingReactions.map((item) => (
              <div
                className={`floating-item ${item.kind}`}
                style={{ left: `${item.offsetX}%`, '--drift-x': `${item.driftX}px` } as CSSProperties}
                key={item.id}
              >
                <div className="floating-inner">
                  <span className="floating-label">{item.label}</span>
                  <span className="floating-author">{item.displayName}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="felt-center">
            <div className="felt-watermark" aria-hidden="true">
              <span>LSI POKER</span>
            </div>
            {isPaused && (
              <div className="pause-board-overlay" role="status" aria-live="polite">
                <strong>{text.room.pausedBannerTitle}</strong>
                <span>{text.room.pausedBannerDesc}</span>
                {isHost && (
                  <button type="button" className="primary-button" onClick={onPauseResume}>
                    {text.room.resumeGameButton}
                  </button>
                )}
              </div>
            )}
            {isDealing && !play ? (
              <div className="dealing-deck" aria-live="polite">
                <div className="deck-stack shuffling" aria-hidden="true">
                  <span className="card-back" />
                  <span className="card-back" />
                  <span className="card-back" />
                  <span className="card-back" />
                  <span className="card-back" />
                  <span className="card-back" />
                </div>
                <span className="shuffle-badge">{text.room.shufflingCards}</span>
              </div>
            ) : (() => {
              const boardCards = play?.cards ?? pokerFireBurst?.cards ?? null
              if (!boardCards) return null
              const isBurstOnly = !play && Boolean(pokerFireBurst)
              const boardPlayerId = play?.playerId ?? pokerFireBurst?.playerId ?? ''
              const boardPlayedAt = play?.playedAt ?? pokerFireBurst?.playedAt ?? 0
              const isPokerPlay = Boolean((play && !play.combination.isBomb && play.combination.highRank === '2') || isBurstOnly)
              const isBombPlay = Boolean(play?.combination.isBomb)
              const isSelfPlay = boardPlayerId === privateState.playerId
              const throwerIndex = room.players.findIndex((p) => p.playerId === boardPlayerId)
              const relX = room.players.length > 1 && throwerIndex >= 0
                ? (throwerIndex + 0.5) / room.players.length - 0.5
                : 0
              const fromX = isSelfPlay ? 0 : Math.round(relX * 220)
              const fromY = isSelfPlay ? 140 : -92
              const fromScale = isSelfPlay ? 1.24 : 0.8
              return (
                <div
                  className={`played-cards ${isBombPlay ? 'bomb' : ''} ${isPokerPlay ? 'is-poker' : ''} ${isBurstOnly ? 'poker-burst' : ''}`}
                  key={`${boardPlayerId}-${boardPlayedAt}-${boardCards.map((c) => c.id).join(',')}`}
                >
                  {boardCards.map((card, index) => {
                    const spread = boardCards.length > 1 ? index - (boardCards.length - 1) / 2 : 0
                    const restRot = spread * 2.2
                    const startRot = restRot + (isSelfPlay ? spread * 7 - 8 : spread * 6 + 9)
                    const style = {
                      '--throw-delay': `${index * 36}ms`,
                      '--throw-from-x': `${fromX + Math.round(spread * 18)}px`,
                      '--throw-from-y': `${fromY}px`,
                      '--throw-from-scale': String(fromScale),
                      '--throw-from-rot': `${startRot.toFixed(1)}deg`,
                      '--throw-rest-rot': `${restRot.toFixed(1)}deg`
                    } as CSSProperties
                    return (
                      <span className="thrown-card" style={style} key={card.id}>
                        <CardView card={card} small />
                      </span>
                    )
                  })}
                </div>
              )
            })()}
            {inInheritance && privateState.submittedInheritanceCards && privateState.submittedInheritanceCards.length > 0 && (
              <p className="warisan-status-pill">
                {text.room.inheritanceSubmittedNote(
                  privateState.submittedInheritanceCards.map((c) => `${c.rank}${suitSymbols[c.suit]}`).join(' '),
                  inheritanceSeconds
                )}
              </p>
            )}
            {inInheritance && hasPassedInheritance && !privateState.submittedInheritanceCards?.length && (
              <p className="warisan-status-pill muted">{text.room.inheritancePassedNote(inheritanceSeconds)}</p>
            )}
            <div className="table-play-actions">
              {(() => {
                const showAutoSkipToggle = !canPlay && canQueueSkip
                return (
                  <button
                    type="button"
                    className={`ghost-button table-action-btn ${showAutoSkipToggle && queuedSkip ? 'queued-skip' : ''}`}
                    disabled={showAutoSkipToggle ? false : (!canPlay || !play || inBombWindow)}
                    onClick={() => {
                      if (showAutoSkipToggle) {
                        onToggleQueueSkip()
                      } else {
                        onPass()
                      }
                    }}
                  >
                    {showAutoSkipToggle
                      ? (queuedSkip ? text.room.queuedSkipActiveButton : text.room.queueSkipButton)
                      : text.room.passButton}
                  </button>
                )
              })()}
              <button
                type="button"
                className={`primary-button table-action-btn ${isBombRespond ? 'bomb-accept-btn' : ''}`}
                disabled={!canPlay || !selectedCards.length}
                onClick={onPlay}
              >
                {isBombRespond
                  ? text.room.bombPlayButton(selectedCards.length)
                  : canSetorInheritance
                    ? text.room.inheritanceSubmitButton(selectedCards.length)
                    : text.room.playButton(selectedCards.length)}
              </button>
            </div>
          </div>
        </div>
        <div className={`hand-dock hand-panel mode-${handMode} ${isPlayerTurn ? 'your-turn' : ''} ${draggedCardId ? 'is-dragging' : ''}`}>
          <div className="hand-heading">
            <div>
              <p className="eyebrow">{text.room.handEyebrow}</p>
              <div className="hand-title-row">
                <h3>{text.room.cardCount(privateState.hand.length)}</h3>
                {isPlayerTurn && (
                  <span className="hand-turn-pill">
                    <span className="your-turn-dot" aria-hidden="true" />
                    {text.room.yourTurnCallout}
                  </span>
                )}
                {handMode !== 'hidden' && <span className="hand-hint">{text.room.dragReorderHint}</span>}
                {(() => {
                  const me = selfPlayer
                  if (me?.roundStatus !== 'finished' && me?.roundStatus !== 'autoWinner') return null
                  const winners = [...(room.round?.autoWinnerIds ?? []), ...(room.round?.finishedOrder ?? [])]
                  const place = winners.indexOf(privateState.playerId) + 1
                  return <span className="seat-winner-badge"><CrownIcon /> {text.room.youWonRound(place)}</span>
                })()}
              </div>
            </div>
            <div className="action-buttons">
              {handMode !== 'hidden' && (
                <button
                  type="button"
                  className="ghost-button"
                  onClick={() => setHandMode((prev) => (prev === 'pinned' ? 'auto' : 'pinned'))}
                >
                  {handMode === 'pinned' ? text.room.unpinDeckButton : text.room.pinDeckButton}
                </button>
              )}
              <button
                type="button"
                className="ghost-button"
                aria-expanded={handMode !== 'hidden'}
                onClick={() => setHandMode((prev) => (prev === 'hidden' ? 'auto' : 'hidden'))}
              >
                {handMode === 'hidden' ? text.room.showDeckButton : text.room.hideDeckButton}
              </button>
              {handMode !== 'hidden' && customOrder.length > 0 && (
                <button type="button" className="ghost-button" onClick={() => setCustomOrder([])}>{text.room.resetOrderButton}</button>
              )}
              {handMode !== 'hidden' && selectedCards.length > 0 && (
                <button type="button" className="ghost-button" onClick={() => setSelectedCards([])}>{text.room.clearSelectionButton}</button>
              )}
            </div>
          </div>
          {handMode !== 'hidden' && (
            <div
              className={`hand-cards ${isWrappedMultiDeck ? 'wrapped' : 'fanned'}`}
              style={{ '--fan-overlap': fanOverlap } as CSSProperties}
              onPointerLeave={() => {
                lastHoveredCardIdRef.current = null
              }}
            >
              {hand.map((card, index) => {
                const isLocked = card.playable === false
                const isSelectable = !isLocked
                const isWeaker = !isLocked && beatingCardIds !== null && !beatingCardIds.has(card.id)
                const isBeatable = !isLocked && beatingCardIds !== null && beatingCardIds.has(card.id)
                const t = hand.length > 1 ? (index / (hand.length - 1)) * 2 - 1 : 0
                const fanRotate = `${(t * maxFanAngle).toFixed(2)}deg`
                const fanY = `${isWrappedMultiDeck ? 0 : (t * t * 8).toFixed(1)}px`
                const slotStyle = {
                  '--fan-rotate': fanRotate,
                  '--fan-y': fanY,
                  ...(isDealing ? { '--deal-delay': `${650 + index * dealStepMs}ms`, '--deal-tilt': `${((index % 5) - 2) * 3}deg` } : {})
                } as CSSProperties
                return (
                  <div
                    className={`card-slot ${selected.has(card.id) ? 'has-selected' : ''} ${isDealing ? 'dealing' : ''} ${draggedCardId === card.id ? 'dragging' : ''} ${dragOverCardId === card.id ? 'drag-over' : ''}`}
                    style={slotStyle}
                    draggable={!isDealing}
                    onPointerEnter={(event) => {
                      if (event.pointerType === 'touch') return
                      if (isDealing || draggedCardId) return
                      if (lastHoveredCardIdRef.current === card.id) return
                      lastHoveredCardIdRef.current = card.id
                      playCardHoverSound(index, hand.length)
                    }}
                    onDragStart={(event) => {
                      setDraggedCardId(card.id)
                      event.dataTransfer.effectAllowed = 'move'
                      event.dataTransfer.setData('text/plain', card.id)
                    }}
                    onDragOver={(event) => {
                      if (!draggedCardId || draggedCardId === card.id) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                      if (dragOverCardId !== card.id) setDragOverCardId(card.id)
                    }}
                    onDragLeave={() => {
                      if (dragOverCardId === card.id) setDragOverCardId(null)
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      const sourceId = draggedCardId ?? event.dataTransfer.getData('text/plain')
                      if (sourceId && sourceId !== card.id) reorderCard(sourceId, card.id)
                      setDraggedCardId(null)
                      setDragOverCardId(null)
                    }}
                    onDragEnd={() => {
                      setDraggedCardId(null)
                      setDragOverCardId(null)
                    }}
                    key={card.id}
                  >
                    <button
                      type="button"
                      className={`card-button ${selected.has(card.id) ? 'selected' : ''} ${isWeaker ? 'weaker' : ''} ${!isSelectable ? 'inactive' : ''}`}
                      aria-disabled={!isSelectable}
                      onClick={() => {
                        if (!isSelectable) return
                        toggleCard(card.id)
                      }}
                    >
                      <CardView card={card} weaker={isWeaker} beatable={isBeatable} />
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </section>
      {hasRightColumn && (
        <aside className="right-column">
          {showHistoryPanel && (
            <div className="panel history-panel">
              <div className="side-heading">
                <span className="eyebrow">{text.room.historyTitle}</span>
                <div className="panel-heading-actions">
                  <span>{text.room.historyCount(history.length)}</span>
                  <button type="button" className="panel-toggle-btn" onClick={() => setShowHistoryPanel(false)} title={text.room.hidePanel} aria-label={text.room.hidePanel}>✕</button>
                </div>
              </div>
              {history.length === 0 ? (
                <p className="muted history-empty">{text.room.historyEmpty}</p>
              ) : (
                <ol className="history-list">
                  {history.slice(-3).reverse().map((entry, reverseIndex) => {
                    const stepNumber = history.length - reverseIndex
                    const isLatest = reverseIndex === 0
                    const isSelf = entry.playerId === privateState.playerId
                    const name = playerNames.get(entry.playerId) ?? 'Pemain'
                    return (
                      <li className={`history-item ${isLatest ? 'latest' : ''}`} key={`${entry.playedAt}-${stepNumber}`}>
                        <div className="history-meta">
                          <span className="history-step">#{stepNumber}</span>
                          <strong>{name}{isSelf ? ` (${text.room.youBadge})` : ''}</strong>
                          {entry.combination.isBomb && <span className="history-badge bomb">{text.room.bombBadge}</span>}
                          {entry.autoContinue && <span className="history-badge">{text.room.autoContinueBadge}</span>}
                          {entry.autoPlayed && <span className="history-badge auto">{text.room.autoPlayedBadge}</span>}
                        </div>
                        <div className="history-cards">
                          {entry.cards.map((card) => {
                            const red = card.suit === 'hearts' || card.suit === 'diamonds'
                            return (
                              <span className={`history-card ${red ? 'red' : ''}`} key={card.id}>
                                {card.rank}{suitSymbols[card.suit]}
                              </span>
                            )
                          })}
                          <span className="history-combo">{entry.combination.type}</span>
                        </div>
                      </li>
                    )
                  })}
                </ol>
              )}
            </div>
          )}
          {showReactionsPanel && (
            <div className="panel reaction-panel">
              <div className="side-heading">
                <span className="eyebrow">{text.room.reactionsTitle}</span>
                <button type="button" className="panel-toggle-btn" onClick={() => setShowReactionsPanel(false)} title={text.room.hidePanel} aria-label={text.room.hidePanel}>✕</button>
              </div>
              <div className="reaction-bar">
                <div className="reaction-group">
                  <span className="reaction-label">{text.room.emotesLabel}</span>
                  <div className="emote-strip">
                    {QUICK_EMOTES.map((emote) => (
                      <button type="button" className="emote-btn" key={emote} onClick={() => onSendEmote(emote)} aria-label={`Emote ${emote}`}>{emote}</button>
                    ))}
                  </div>
                </div>
                <div className="reaction-group">
                  <div className="soundboard-head-row">
                    <span className="reaction-label">{text.room.soundboardLabel}</span>
                    <button
                      type="button"
                      className="panel-toggle-btn"
                      onClick={() => setManageSoundboard((prev) => !prev)}
                    >
                      {manageSoundboard ? text.room.doneManageSoundboardButton : text.room.manageSoundboardButton}
                    </button>
                  </div>
                  {!manageSoundboard ? (
                    <div className="soundboard-strip">
                      {soundboardClips.map((clip) => (
                        <button type="button" className="soundboard-btn custom" key={clip.id} onClick={() => onPlaySoundboard(clip.id, clip.name)}>🔊 {clip.name}</button>
                      ))}
                      <button type="button" className="soundboard-btn upload" onClick={onOpenSoundboardUpload}>{text.room.uploadSoundboardButton}</button>
                    </div>
                  ) : (
                    <div className="soundboard-manage-inline">
                      {soundboardClips.length === 0 ? (
                        <p className="muted soundboard-empty-inline">{text.room.soundEmpty}</p>
                      ) : soundboardClips.map((clip) => {
                        const clipVolume = clipVolumes[clip.id] ?? getClipVolume(clip.id, clip.volumePercent ?? 100)
                        return (
                          <div className="soundboard-inline-row" key={clip.id}>
                            <div className="soundboard-inline-top">
                              <button type="button" className="soundboard-btn custom" onClick={() => onPlaySoundboard(clip.id, clip.name)}>
                                🔊 {clip.name}
                              </button>
                              <span className="soundboard-vol-badge">{clipVolume}%</span>
                              <button
                                type="button"
                                className="panel-toggle-btn soundboard-inline-del"
                                title={text.room.soundDeleteButton}
                                aria-label={`${text.room.soundDeleteButton} ${clip.name}`}
                                onClick={() => onDeleteSoundboard(clip.id)}
                              >
                                ✕
                              </button>
                            </div>
                            <input
                              type="range"
                              className="soundboard-inline-slider"
                              min={0}
                              max={150}
                              step={1}
                              value={clipVolume}
                              aria-label={`${text.room.soundClipVolumeLabel} ${clip.name}`}
                              onChange={(event) => onChangeClipVolume(clip.id, Number(event.target.value))}
                            />
                          </div>
                        )
                      })}
                      <div className="soundboard-manage-footer">
                        <button type="button" className="soundboard-btn upload" onClick={onOpenSoundboardUpload}>{text.room.uploadSoundboardButton}</button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </aside>
      )}
    </section>
  )
}

function CardView({ card, small = false, weaker = false, beatable = false }: { card: Card; small?: boolean; weaker?: boolean; beatable?: boolean }) {
  const red = card.suit === 'hearts' || card.suit === 'diamonds'
  const isCourt = card.rank === 'J' || card.rank === 'Q' || card.rank === 'K'
  return (
    <span
      className={`card ${small ? 'small' : ''} ${red ? 'red' : ''} ${isCourt ? 'court' : ''} ${card.playable === false ? 'locked' : ''} ${weaker ? 'weaker' : ''} ${beatable ? 'beatable' : ''}`}
      aria-label={`${card.rank} ${suitNames[card.suit]}${card.playable === false ? ' terkunci' : ''}`}
    >
      <span className="card-corner">
        <b>{card.rank}</b>
        <i>{suitSymbols[card.suit]}</i>
      </span>
      {isCourt ? (
        <span className="card-court">
          <CourtCardArt rank={card.rank as CourtRank} suit={card.suit} />
        </span>
      ) : (
        <span className="card-pips">
          <PipCardArt rank={card.rank as PipRank} suit={card.suit} />
        </span>
      )}
      <span className="card-corner bottom" aria-hidden="true">
        <b>{card.rank}</b>
        <i>{suitSymbols[card.suit]}</i>
      </span>
    </span>
  )
}

function CrownIcon() {
  return (
    <svg className="crown-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M3 18h18v2H3v-2Zm0-2L1.5 6.5 7 11l5-6 5 6 5.5-4.5L21 16H3Z" fill="currentColor" />
    </svg>
  )
}

function Leaderboard({ rows }: { rows: LeaderboardEntry[] }) {
  return <div className="leaderboard">{rows.map((row, index) => <div className="leaderboard-row" key={row.playerId}><b>{index === 0 && row.wins > 0 ? <CrownIcon /> : null}#{index + 1}</b><span>{row.displayName}</span><span>{text.leaderboard.wins(row.wins)}</span><strong>{text.leaderboard.losses(row.losses)}</strong></div>)}</div>
}

function LeaderboardDrawer({ roomName, leaderboard, onRefresh, onClose }: { roomName: string; leaderboard: LeaderboardEntry[]; onRefresh: () => void; onClose: () => void }) {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer-panel" role="dialog" aria-modal="true" aria-labelledby="leaderboard-drawer-title" onClick={(event) => event.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <p className="eyebrow">{roomName}</p>
            <h3 id="leaderboard-drawer-title">{text.room.leaderboardTitle}</h3>
          </div>
          <div className="drawer-actions">
            <button type="button" className="ghost-button drawer-icon-btn" onClick={onRefresh} title={text.home.refreshRooms} aria-label={text.home.refreshRooms}>↻</button>
            <button type="button" className="ghost-button drawer-icon-btn" onClick={onClose} aria-label={text.room.closeDrawer}>✕</button>
          </div>
        </div>
        <div className="drawer-body">
          {leaderboard.length ? <Leaderboard rows={leaderboard} /> : <p className="muted">{text.room.leaderboardEmpty}</p>}
        </div>
      </aside>
    </div>
  )
}

function SettingsModal({
  muted,
  volume,
  bgmEnabled,
  bgmVolume,
  currentPlayerName,
  onRenamePlayer,
  onToggleMuted,
  onChangeVolume,
  onToggleBgm,
  onChangeBgmVolume,
  onClose
}: {
  muted: boolean
  volume: number
  bgmEnabled: boolean
  bgmVolume: number
  currentPlayerName?: string
  onRenamePlayer?: (nextName: string) => void
  onToggleMuted: () => void
  onChangeVolume: (value: number) => void
  onToggleBgm: () => void
  onChangeBgmVolume: (value: number) => void
  onClose: () => void
}) {
  const [draftName, setDraftName] = useState(currentPlayerName ?? '')
  const [nameSaved, setNameSaved] = useState(false)

  useEffect(() => {
    setDraftName(currentPlayerName ?? '')
  }, [currentPlayerName])

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal-card settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-modal-title" onClick={(event) => event.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <p className="eyebrow">{text.room.settingsButton}</p>
            <h3 id="settings-modal-title">{text.room.settingsTitle}</h3>
          </div>
          <button type="button" className="ghost-button drawer-icon-btn" onClick={onClose} aria-label={text.room.closeDrawer}>✕</button>
        </div>
        <div className="settings-body">
          {currentPlayerName !== undefined && onRenamePlayer && (
            <form
              className="settings-section settings-name-form"
              onSubmit={(event) => {
                event.preventDefault()
                const trimmed = draftName.trim()
                if (!trimmed) return
                onRenamePlayer(trimmed)
                setNameSaved(true)
              }}
            >
              <label className="settings-name-label" htmlFor="ingame-player-name">{text.room.editNameLabel}</label>
              <div className="settings-name-row">
                <input
                  id="ingame-player-name"
                  value={draftName}
                  maxLength={24}
                  placeholder={text.home.playerNamePlaceholder}
                  onChange={(event) => {
                    setDraftName(event.target.value)
                    setNameSaved(false)
                  }}
                />
                <button
                  type="submit"
                  className="primary-button"
                  disabled={!draftName.trim() || draftName.trim() === currentPlayerName}
                >
                  {text.room.saveNameButton}
                </button>
              </div>
              {nameSaved && draftName.trim() === currentPlayerName && (
                <span className="settings-name-saved">{text.room.nameSavedNote}</span>
              )}
            </form>
          )}
          <div className="settings-section">
            <label className="checkbox settings-toggle">
              <input type="checkbox" checked={!muted} onChange={onToggleMuted} />
              <span>{text.room.soundEnabledLabel}</span>
            </label>
            <div className="volume-control">
              <div className="volume-label-row">
                <span>{text.room.soundVolumeLabel}</span>
                <strong>{muted ? '0%' : `${volume}%`}</strong>
              </div>
              <input
                type="range"
                min={0}
                max={150}
                step={1}
                value={muted ? 0 : volume}
                onChange={(event) => onChangeVolume(Number(event.target.value))}
              />
            </div>
          </div>
          <div className="settings-section">
            <label className="checkbox settings-toggle">
              <input type="checkbox" checked={bgmEnabled} onChange={onToggleBgm} />
              <span>{text.room.bgmEnabledLabel}</span>
            </label>
            <div className="volume-control">
              <div className="volume-label-row">
                <span>{text.room.bgmVolumeLabel}</span>
                <strong>{bgmEnabled ? `${bgmVolume}%` : '0%'}</strong>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={bgmEnabled ? bgmVolume : 0}
                onChange={(event) => onChangeBgmVolume(Number(event.target.value))}
              />
            </div>
          </div>
          <p className="settings-device-note">{text.room.deviceSettingsNote}</p>
          <div className="modal-actions">
            <button type="button" className="ghost-button" onClick={() => playYourTurnSound()}>{text.room.testSoundButton}</button>
            <button type="button" className="primary-button" onClick={onClose}>{text.room.closeDrawer}</button>
          </div>
        </div>
      </div>
    </div>
  )
}

function BombPromptModal({ playedBy, cards, secondsLeft, onAccept, onDecline }: { playedBy: string; cards: Card[]; secondsLeft: number | null; onAccept: () => void; onDecline: () => void }) {
  return (
    <div className="modal-backdrop">
      <div className="panel modal-card bomb-prompt-modal" role="dialog" aria-modal="true" aria-labelledby="bomb-prompt-title">
        <p className="eyebrow">{text.room.bombPromptEyebrow(secondsLeft)}</p>
        <div className="bomb-prompt-cards">
          {cards.map((card) => <CardView card={card} key={card.id} small />)}
        </div>
        <h2 id="bomb-prompt-title">{text.room.bombPromptTitle}</h2>
        <p className="modal-reason">{text.room.bombPromptDesc(playedBy)}</p>
        <div className="modal-actions">
          <button type="button" className="ghost-button" onClick={onDecline}>{text.room.bombPromptDecline}</button>
          <button type="button" className="primary-button bomb-accept-btn" onClick={onAccept}>{text.room.bombPromptAccept}</button>
        </div>
      </div>
    </div>
  )
}

function ScreenFireOverlay({ fireKey, onDone }: { fireKey: string; onDone: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const onDoneRef = useRef(onDone)
  onDoneRef.current = onDone

  useEffect(() => {
    const canvas = canvasRef.current
    const video = videoRef.current
    if (!canvas || !video) return

    let cancelled = false
    let rafId = 0

    const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false })
    let program: WebGLProgram | null = null
    let texture: WebGLTexture | null = null
    let uvScaleLoc: WebGLUniformLocation | null = null
    let uvOffsetLoc: WebGLUniformLocation | null = null

    if (gl) {
      const vsSrc = `
        attribute vec2 a_pos;
        uniform vec2 u_uvScale;
        uniform vec2 u_uvOffset;
        varying vec2 v_uv;
        void main() {
          gl_Position = vec4(a_pos, 0.0, 1.0);
          vec2 uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
          v_uv = uv * u_uvScale + u_uvOffset;
        }
      `
      const fsSrc = `
        precision mediump float;
        uniform sampler2D u_tex;
        varying vec2 v_uv;
        void main() {
          vec4 c = texture2D(u_tex, v_uv);
          float maxRB = max(c.r, c.b);
          float excess = c.g - maxRB;
          float alpha = 1.0 - smoothstep(0.03, 0.22, excess);
          if (c.g > 0.14 && c.r < 0.09 && c.b < 0.09) {
            alpha = 0.0;
          }
          float cleanG = excess > 0.0 ? min(c.g, c.r * 0.88 + c.b * 0.12) : c.g;
          gl_FragColor = vec4(c.r, cleanG, c.b, alpha * 0.72);
        }
      `
      const compile = (type: number, src: string) => {
        const shader = gl.createShader(type)
        if (!shader) return null
        gl.shaderSource(shader, src)
        gl.compileShader(shader)
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          gl.deleteShader(shader)
          return null
        }
        return shader
      }
      const vs = compile(gl.VERTEX_SHADER, vsSrc)
      const fs = compile(gl.FRAGMENT_SHADER, fsSrc)
      if (vs && fs) {
        program = gl.createProgram()
        if (program) {
          gl.attachShader(program, vs)
          gl.attachShader(program, fs)
          gl.linkProgram(program)
          if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
            gl.useProgram(program)
            const buf = gl.createBuffer()
            gl.bindBuffer(gl.ARRAY_BUFFER, buf)
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW)
            const posLoc = gl.getAttribLocation(program, 'a_pos')
            gl.enableVertexAttribArray(posLoc)
            gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)
            uvScaleLoc = gl.getUniformLocation(program, 'u_uvScale')
            uvOffsetLoc = gl.getUniformLocation(program, 'u_uvOffset')
            texture = gl.createTexture()
            gl.bindTexture(gl.TEXTURE_2D, texture)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
            gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
            gl.enable(gl.BLEND)
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
          } else {
            program = null
          }
        }
      }
    }

    const ctx2d = !program ? canvas.getContext('2d', { willReadFrequently: true }) : null

    const resize = () => {
      if (program) {
        canvas.width = Math.min(1280, Math.max(320, window.innerWidth))
        canvas.height = Math.min(720, Math.max(240, window.innerHeight))
        gl?.viewport(0, 0, canvas.width, canvas.height)
      } else {
        canvas.width = 640
        canvas.height = 360
      }
    }
    resize()
    window.addEventListener('resize', resize)

    const drawFrame = () => {
      if (cancelled) return
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (gl && program && texture) {
          const canvasAspect = canvas.width / Math.max(1, canvas.height)
          const videoAspect = video.videoWidth / Math.max(1, video.videoHeight)
          let sx = 1
          let sy = 1
          if (canvasAspect > videoAspect) {
            sy = videoAspect / canvasAspect
          } else {
            sx = canvasAspect / videoAspect
          }
          gl.uniform2f(uvScaleLoc, sx, sy)
          gl.uniform2f(uvOffsetLoc, (1 - sx) * 0.5, (1 - sy) * 0.5)
          gl.clearColor(0, 0, 0, 0)
          gl.clear(gl.COLOR_BUFFER_BIT)
          gl.bindTexture(gl.TEXTURE_2D, texture)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video)
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
        } else if (ctx2d) {
          ctx2d.drawImage(video, 0, 0, canvas.width, canvas.height)
          const frame = ctx2d.getImageData(0, 0, canvas.width, canvas.height)
          const d = frame.data
          for (let i = 0; i < d.length; i += 4) {
            const r = d[i]
            const g = d[i + 1]
            const b = d[i + 2]
            const maxRB = r > b ? r : b
            const excess = g - maxRB
            if (excess > 12 || (g > 36 && r < 24 && b < 24)) {
              const t = Math.min(1, Math.max(0, (excess - 8) / 48))
              d[i + 3] = Math.round(d[i + 3] * (1 - t) * 0.72)
              if (excess > 0) d[i + 1] = Math.min(g, Math.round(r * 0.88 + b * 0.12))
            } else {
              d[i + 3] = Math.round(d[i + 3] * 0.72)
            }
          }
          ctx2d.putImageData(frame, 0, 0)
        }
      }
      if (!video.ended) {
        rafId = window.requestAnimationFrame(drawFrame)
      }
    }

    const handleEnded = () => {
      if (!cancelled) onDoneRef.current()
    }
    video.addEventListener('ended', handleEnded)
    video.addEventListener('error', handleEnded)
    video.currentTime = 0
    void video.play().catch(() => {
      if (!cancelled) onDoneRef.current()
    })
    rafId = window.requestAnimationFrame(drawFrame)

    return () => {
      cancelled = true
      window.cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
      video.removeEventListener('ended', handleEnded)
      video.removeEventListener('error', handleEnded)
      video.pause()
    }
  }, [fireKey])

  return (
    <div className="screen-fire-overlay" key={fireKey} aria-hidden="true">
      <video
        ref={videoRef}
        className="screen-fire-source"
        src="/effects/poker-fire.mp4"
        muted
        playsInline
        preload="auto"
      />
      <canvas ref={canvasRef} className="screen-fire-canvas" />
    </div>
  )
}

function SoundboardUploadPage({
  apiBaseUrl,
  clips,
  clipVolumes,
  hasActiveRoom,
  onBack,
  onUploaded,
  onDeleted,
  onChangeClipVolume
}: {
  apiBaseUrl: string
  clips: SoundboardClip[]
  clipVolumes: Record<string, number>
  hasActiveRoom: boolean
  onBack: () => void
  onUploaded: (clip: SoundboardClip) => void
  onDeleted: (clipId: string) => void
  onChangeClipVolume: (clipId: string, volumePercent: number) => void
}) {
  const [name, setName] = useState('')
  const [uploadVolume, setUploadVolume] = useState(100)
  const [file, setFile] = useState<File | null>(null)
  const [decoded, setDecoded] = useState<{ buffer: AudioBuffer; peaks: number[]; duration: number } | null>(null)
  const [trimStart, setTrimStart] = useState(0)
  const [trimEnd, setTrimEnd] = useState(0)
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [uploading, setUploading] = useState(false)
  const stopPreviewRef = useRef<(() => void) | null>(null)

  function stopPreview() {
    stopPreviewRef.current?.()
    stopPreviewRef.current = null
    setIsPreviewPlaying(false)
  }

  useEffect(() => {
    return () => {
      stopPreviewRef.current?.()
    }
  }, [])

  async function handleFileSelect(selectedFile: File | null) {
    stopPreview()
    setUploadError('')
    setDecoded(null)
    setTrimStart(0)
    setTrimEnd(0)
    setFile(selectedFile)
    if (!selectedFile) return

    if (!name.trim()) {
      setName(selectedFile.name.replace(/\.[^.]+$/, '').slice(0, 32))
    }
    try {
      const result = await decodeAudioFile(selectedFile)
      setDecoded(result)
      setTrimStart(0)
      setTrimEnd(Number(Math.min(5, result.duration).toFixed(1)))
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Gagal membaca file audio')
    }
  }

  function updateStart(rawStart: number) {
    if (!decoded) return
    stopPreview()
    const minLen = Math.min(0.2, decoded.duration)
    const nextStart = Number(Math.max(0, Math.min(decoded.duration - minLen, rawStart)).toFixed(1))
    let nextEnd = trimEnd
    if (nextEnd - nextStart > 5) nextEnd = Number(Math.min(decoded.duration, nextStart + 5).toFixed(1))
    if (nextEnd - nextStart < minLen) nextEnd = Number(Math.min(decoded.duration, nextStart + minLen).toFixed(1))
    setTrimStart(nextStart)
    setTrimEnd(nextEnd)
  }

  function updateEnd(rawEnd: number) {
    if (!decoded) return
    stopPreview()
    const minLen = Math.min(0.2, decoded.duration)
    const nextEnd = Number(Math.min(decoded.duration, Math.max(minLen, rawEnd)).toFixed(1))
    let nextStart = trimStart
    if (nextEnd - nextStart > 5) nextStart = Number(Math.max(0, nextEnd - 5).toFixed(1))
    if (nextEnd - nextStart < minLen) nextStart = Number(Math.max(0, nextEnd - minLen).toFixed(1))
    setTrimStart(nextStart)
    setTrimEnd(nextEnd)
  }

  function jumpToRatio(ratio: number) {
    if (!decoded) return
    stopPreview()
    const currentLen = Math.min(5, Math.max(0.2, trimEnd - trimStart))
    const maxStart = Math.max(0, decoded.duration - currentLen)
    const nextStart = Number(Math.min(maxStart, Math.max(0, ratio * decoded.duration)).toFixed(1))
    const nextEnd = Number(Math.min(decoded.duration, nextStart + currentLen).toFixed(1))
    setTrimStart(nextStart)
    setTrimEnd(nextEnd)
  }

  function togglePreview() {
    if (!decoded) return
    if (isPreviewPlaying) {
      stopPreview()
      return
    }
    setIsPreviewPlaying(true)
    stopPreviewRef.current = playAudioSlice(decoded.buffer, trimStart, trimEnd, () => {
      stopPreviewRef.current = null
      setIsPreviewPlaying(false)
    }, uploadVolume)
  }

  const clipDuration = Math.max(0, Number((trimEnd - trimStart).toFixed(1)))

  async function handleUpload() {
    if (!file || !decoded || !name.trim() || clipDuration <= 0 || clipDuration > 5) return
    stopPreview()
    setUploading(true)
    setUploadError('')
    try {
      const isUntrimmedOriginal =
        decoded.duration <= 5 &&
        trimStart === 0 &&
        Math.abs(trimEnd - decoded.duration) < 0.08 &&
        file.size <= 1024 * 1024

      let bytes: Uint8Array
      let mimeType: string
      let finalDuration: number

      if (isUntrimmedOriginal) {
        bytes = new Uint8Array(await file.arrayBuffer())
        mimeType = file.type || 'audio/mpeg'
        finalDuration = decoded.duration
      } else {
        const trimmed = encodeTrimmedWav(decoded.buffer, trimStart, trimEnd)
        bytes = trimmed.bytes
        mimeType = trimmed.mimeType
        finalDuration = trimmed.durationSeconds
      }

      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      }
      const dataBase64 = btoa(binary)
      const response = await fetch(`${apiBaseUrl}/api/soundboard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          mimeType,
          durationSeconds: finalDuration,
          volumePercent: uploadVolume,
          dataBase64
        })
      })
      const payload = await response.json() as SoundboardClip & { message?: string }
      if (!response.ok) throw new Error(payload.message ?? 'Upload gagal')
      onUploaded(payload)
      setName('')
      setUploadVolume(100)
      setFile(null)
      setDecoded(null)
      setTrimStart(0)
      setTrimEnd(0)
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload gagal')
    } finally {
      setUploading(false)
    }
  }

  async function handleDelete(clipId: string) {
    try {
      const response = await fetch(`${apiBaseUrl}/api/soundboard/${clipId}`, { method: 'DELETE' })
      if (response.ok) onDeleted(clipId)
    } catch {
      // ignore network error
    }
  }

  return (
    <main className="shell room-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">{text.room.soundboardPageEyebrow}</p>
          <h2>{text.room.soundboardPageTitle}</h2>
        </div>
        <button type="button" className="ghost-button" onClick={() => { stopPreview(); onBack() }}>
          {hasActiveRoom ? text.room.backToRoom : text.room.backToHome}
        </button>
      </header>
      <section className="lobby-layout soundboard-layout">
        <div className="panel">
          <p className="muted soundboard-desc">{text.room.soundboardPageDesc}</p>
          <label>
            {text.room.soundNameLabel}
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder={text.room.soundNamePlaceholder} maxLength={32} />
          </label>
          <label>
            {text.room.soundFileLabel}
            <input type="file" accept="audio/*" onChange={(event) => void handleFileSelect(event.target.files?.[0] ?? null)} />
          </label>
          {decoded && (
            <div className="trim-editor">
              <p className={`duration-status ${decoded.duration > 5 ? 'trim-needed' : 'valid'}`}>
                {decoded.duration > 5 ? text.room.soundTrimNotice(decoded.duration) : text.room.soundDetectedDuration(decoded.duration)}
              </p>
              <div className="waveform" role="group" aria-label={text.room.soundTrimHint}>
                {decoded.peaks.map((peak, index) => {
                  const posTime = (index / decoded.peaks.length) * decoded.duration
                  const inSelection = posTime >= trimStart && posTime <= trimEnd
                  return (
                    <button
                      type="button"
                      key={index}
                      className={`wave-bar ${inSelection ? 'selected' : ''}`}
                      style={{ height: `${Math.round(peak * 100)}%` }}
                      onClick={() => jumpToRatio(index / decoded.peaks.length)}
                      title={`${posTime.toFixed(1)}s`}
                    />
                  )
                })}
              </div>
              <p className="trim-hint">{text.room.soundTrimHint}</p>
              <div className="trim-sliders">
                <label>
                  <span>{text.room.soundTrimStartLabel}: <strong>{trimStart.toFixed(1)}s</strong></span>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, Number((decoded.duration - Math.min(0.2, decoded.duration)).toFixed(1)))}
                    step={0.1}
                    value={trimStart}
                    onChange={(event) => updateStart(Number(event.target.value))}
                  />
                </label>
                <label>
                  <span>{text.room.soundTrimEndLabel}: <strong>{trimEnd.toFixed(1)}s</strong></span>
                  <input
                    type="range"
                    min={Math.min(0.2, decoded.duration)}
                    max={Number(decoded.duration.toFixed(1))}
                    step={0.1}
                    value={trimEnd}
                    onChange={(event) => updateEnd(Number(event.target.value))}
                  />
                </label>
              </div>
              <p className={`duration-status ${clipDuration > 5 ? 'invalid' : 'valid'}`}>
                {text.room.soundTrimRangeLabel(trimStart, trimEnd, clipDuration)}
              </p>
              <div className="volume-control">
                <div className="volume-label-row">
                  <span>{text.room.soundClipVolumeLabel}</span>
                  <strong>{uploadVolume}%</strong>
                </div>
                <input
                  type="range"
                  min={0}
                  max={150}
                  step={1}
                  value={uploadVolume}
                  onChange={(event) => setUploadVolume(Number(event.target.value))}
                />
              </div>
            </div>
          )}
          {uploadError && <p className="error">{uploadError}</p>}
          <div className="modal-actions soundboard-actions">
            {decoded && (
              <button type="button" className="ghost-button" onClick={togglePreview}>
                {isPreviewPlaying ? text.room.soundStopButton : text.room.soundPreviewButton}
              </button>
            )}
            <button
              type="button"
              className="primary-button"
              disabled={uploading || !file || !decoded || !name.trim() || clipDuration <= 0 || clipDuration > 5}
              onClick={() => void handleUpload()}
            >
              {uploading ? text.room.soundUploading : text.room.soundUploadButton}
            </button>
          </div>
        </div>
        <div className="panel soundboard-list-panel">
          <h3>{text.room.soundCustomTitle}</h3>
          {clips.length === 0 ? (
            <p className="muted">{text.room.soundEmpty}</p>
          ) : (
            <div className="soundboard-manage-list">
              {clips.map((clip) => {
                const clipVol = clipVolumes[clip.id] ?? getClipVolume(clip.id, clip.volumePercent ?? 100)
                return (
                  <div className="soundboard-manage-row" key={clip.id}>
                    <div className="soundboard-manage-info">
                      <strong>{clip.name}</strong>
                      <p>{clip.durationSeconds.toFixed(1)}s</p>
                      <label className="soundboard-row-volume">
                        <span>{text.room.soundClipVolumeLabel}: <strong>{clipVol}%</strong></span>
                        <input
                          type="range"
                          min={0}
                          max={150}
                          step={1}
                          value={clipVol}
                          onChange={(event) => onChangeClipVolume(clip.id, Number(event.target.value))}
                        />
                      </label>
                    </div>
                    <div className="action-buttons">
                      <button type="button" className="ghost-button" onClick={() => void playSoundboardClip(clip.id, `${apiBaseUrl}/api/soundboard/${clip.id}/audio`, clip.volumePercent ?? 100)}>
                        {text.room.soundPreviewButton}
                      </button>
                      <button type="button" className="danger-button" onClick={() => void handleDelete(clip.id)}>
                        {text.room.soundDeleteButton}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </section>
    </main>
  )
}
