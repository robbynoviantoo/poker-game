import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { canBeat, evaluateCombination, findFirstBombIds, getBeatingCardIds, hasBomb, nextPlayer, sortHand, type Card, type InheritanceResult, type PlayRecord, type PrivateRoomState, type PublicRoomState, type RoomChatMessage, type RoomListItem } from '@pokeran/game'
import { CourtCardArt, PipCardArt, type CourtRank, type PipRank } from './courtArt'
import { ChristmasSnowfall } from './components/ChristmasSnowfall'
import {
  getPreloadedAssetObjectUrl,
  isGameBundleCached,
  preloadGameResources,
  preloadSoundboardUrls,
  type GameAssetProgress
} from './assets/gameAssets.ts'
import {
  announceCardCombination,
  decodeAudioFile,
  encodeTrimmedWav,
  getAllClipVolumes,
  getBacksoundVolume,
  getClipVolume,
  getMutedSoundboardPlayerIds,
  getPostCardVoiceDelay,
  getSoundVolume,
  isBacksoundEnabled,
  isCardVoiceEnabled,
  isSoundMuted,
  playAudioSlice,
  playBombExplosionSound,
  playCardHoverSound,
  playCardSelectSound,
  playCardsPlayedSound,
  playChatMessageSound,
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
  playWarisanWinSound,
  playYourTurnSound,
  preloadBombCardVoices,
  preloadHandCardVoices,
  setBacksoundEnabled,
  setBacksoundVolume,
  setCardVoiceEnabled,
  setClipVolume,
  setSoundMuted,
  setSoundVolume,
  stopActiveSoundboardClip,
  toggleMutedSoundboardPlayer,
  unlockAudio
} from './audio/soundEffects.ts'

type PlayerSession = { room: string; playerId: string; playerName: string; reconnectToken: string }
type OptimisticAction =
  | {
      kind: 'play'
      roomId: string
      roundNumber: number
      cardIds: string[]
      cardKey: string
      play: PlayRecord
      submittedAt: number
    }
  | {
      kind: 'pass'
      roomId: string
      roundNumber: number
      submittedAt: number
    }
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
type LeaderboardEntry = { playerId: string; displayName: string; rounds: number; wins: number; losses: number; points: number }
type SoundboardClip = { id: string; name: string; mimeType: string; durationSeconds: number; volumePercent?: number; createdAt: number }
type FloatingReaction = { id: string; kind: 'emote' | 'soundboard'; playerId: string; displayName: string; label: string; offsetX: number; driftX: number }
type BombBlastState = { key: string; bomberName: string; victimName: string; isVictim: boolean; cards: Card[] }
type FinalCardRevealState = { key: string; play: PlayRecord; playerName: string; isLastTwoLoss: boolean }

const QUICK_EMOTES = ['😂', '🔥', '😎', '😱', '😭', '👏', '💣', '👑'] as const
const SHUFFLE_LEAD_MS = 1360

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
  const [hostSpectator, setHostSpectator] = useState(false)
  const [selectedCards, setSelectedCards] = useState<string[]>([])
  const [queuedSkip, setQueuedSkip] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [soundMuted, setSoundMutedState] = useState(() => isSoundMuted())
  const [cardVoiceEnabled, setCardVoiceEnabledState] = useState(() => isCardVoiceEnabled())
  const [soundVolume, setSoundVolumeState] = useState(() => getSoundVolume())
  const [bgmEnabled, setBgmEnabledState] = useState(() => isBacksoundEnabled())
  const [bgmVolume, setBgmVolumeState] = useState(() => getBacksoundVolume())
  const [snowfallEnabled, setSnowfallEnabled] = useState(() => {
    try {
      return window.localStorage.getItem('pokeran:snowfall') !== '0'
    } catch {
      return true
    }
  })
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [roomSettingsOpen, setRoomSettingsOpen] = useState(false)
  const [roomMenuOpen, setRoomMenuOpen] = useState(false)
  const [roundResultModalOpen, setRoundResultModalOpen] = useState(false)
  const [declinedBombKey, setDeclinedBombKey] = useState<string | null>(null)
  const [leaderboardDrawerOpen, setLeaderboardDrawerOpen] = useState(false)
  const [soundboardClips, setSoundboardClips] = useState<SoundboardClip[]>([])
  const [clipVolumes, setClipVolumes] = useState<Record<string, number>>(() => getAllClipVolumes())
  const [mutedSoundboardIds, setMutedSoundboardIds] = useState<string[]>(() => getMutedSoundboardPlayerIds())
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([])
  const [dealingState, setDealingState] = useState<{ key: string; cardCount: number; openingTurn: boolean; stage: 'shuffling' | 'dealing'; leadMs: number } | null>(null)
  const [pendingStopShuffle, setPendingStopShuffle] = useState(false)
  const [pokerFireBurst, setPokerFireBurst] = useState<{ key: string; cards: Card[]; playerId: string; playedAt: number } | null>(null)
  const [bombBlast, setBombBlast] = useState<BombBlastState | null>(null)
  const [finalCardReveal, setFinalCardReveal] = useState<FinalCardRevealState | null>(null)
  const [warisanNotice, setWarisanNotice] = useState<InheritanceResult | null>(null)
  const [turnSplash, setTurnSplash] = useState<{ key: string; mode: string } | null>(null)
  const [chatMessages, setChatMessages] = useState<RoomChatMessage[]>([])
  const [chatOpen, setChatOpen] = useState(false)
  const [unreadChatCount, setUnreadChatCount] = useState(0)
  const [chatPopups, setChatPopups] = useState<RoomChatMessage[]>([])
  const [seatChatBubbles, setSeatChatBubbles] = useState<Record<string, RoomChatMessage>>({})
  const [optimisticAction, setOptimisticAction] = useState<OptimisticAction | null>(null)
  const [pendingRaceAction, setPendingRaceAction] = useState(false)
  const [assetProgress, setAssetProgress] = useState<GameAssetProgress>(() => {
    const cached = isGameBundleCached()
    return {
      loaded: cached ? 1 : 0,
      total: cached ? 1 : 113,
      loadedBytes: 0,
      percent: cached ? 100 : 0,
      stage: cached ? 'ready' : 'visuals',
      done: cached,
      fromCache: cached
    }
  })
  const [loaderDismissed, setLoaderDismissed] = useState(() => isGameBundleCached())
  const apiBaseUrl = useMemo(() => getApiBaseUrl(), [])
  const roomRef = useRef<PrivateRoomState | null>(null)
  roomRef.current = room
  const chatOpenRef = useRef(false)
  chatOpenRef.current = chatOpen
  const burgerButtonRef = useRef<HTMLButtonElement | null>(null)
  const soundboardClipsRef = useRef<SoundboardClip[]>([])
  soundboardClipsRef.current = soundboardClips
  const mutedSoundboardIdsRef = useRef<string[]>([])
  mutedSoundboardIdsRef.current = mutedSoundboardIds
  const pendingSoundboardClientIdsRef = useRef<Map<string, number>>(new Map())
  const suppressedServerSoundRef = useRef<{ kind: 'play'; cardKey: string; at: number } | { kind: 'pass'; at: number } | null>(null)
  const lastTurnSplashKeyRef = useRef<string | null>(null)
  const animatedRoundsRef = useRef<Set<string>>(new Set())
  const lastWarnedTurnRef = useRef<string | null>(null)
  const autoSkipKeyRef = useRef<string | null>(null)
  const leavingJoinCodeRef = useRef<string | null>(null)
  const bombModalTimerRef = useRef<number | null>(null)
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
    void preloadGameResources(apiBaseUrl, (progress) => {
      setAssetProgress(progress)
    })
  }, [apiBaseUrl])

  useEffect(() => {
    if (!assetProgress.done || loaderDismissed) return
    const timer = window.setTimeout(() => setLoaderDismissed(true), 260)
    return () => window.clearTimeout(timer)
  }, [assetProgress.done, loaderDismissed])

  useEffect(() => {
    fetch(`${apiBaseUrl}/api/soundboard`)
      .then((res) => (res.ok ? res.json() : []))
      .then((list: SoundboardClip[]) => {
        if (Array.isArray(list)) setSoundboardClips(list)
      })
      .catch(() => {})
  }, [apiBaseUrl])

  useEffect(() => {
    if (soundboardClips.length === 0) return
    preloadSoundboardUrls(soundboardClips.map((clip) => `${apiBaseUrl}/api/soundboard/${clip.id}/audio`))
  }, [apiBaseUrl, soundboardClips])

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
    if (!optimisticAction && !pendingRaceAction) return
    const timer = window.setTimeout(() => {
      setOptimisticAction(null)
      setPendingRaceAction(false)
      suppressedServerSoundRef.current = null
    }, 3500)
    return () => window.clearTimeout(timer)
  }, [optimisticAction, pendingRaceAction])

  function exitRoomToHome(bannerError: string, closedJoinCode?: string, wsClient: WebSocket | null = socket) {
    clearSession()
    setRoom(null)
    setOptimisticAction(null)
    setPendingRaceAction(false)
    suppressedServerSoundRef.current = null
    setLeaderboard([])
    setSelectedCards([])
    setQueuedSkip(false)
    setDeclinedBombKey(null)
    setRoundResultModalOpen(false)
    setPendingStopShuffle(false)
    setLeaderboardDrawerOpen(false)
    setSettingsOpen(false)
    setRoomSettingsOpen(false)
    setRoomMenuOpen(false)
    if (bombModalTimerRef.current !== null) {
      window.clearTimeout(bombModalTimerRef.current)
      bombModalTimerRef.current = null
    }
    setDealingState(null)
    setPokerFireBurst(null)
    setBombBlast(null)
    setFinalCardReveal(null)
    stopActiveSoundboardClip()
    pendingSoundboardClientIdsRef.current.clear()
    setWarisanNotice(null)
    setFloatingReactions([])
    setChatMessages([])
    setChatOpen(false)
    setUnreadChatCount(0)
    setChatPopups([])
    setSeatChatBubbles({})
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
    if (wsClient?.readyState === WebSocket.OPEN) {
      wsClient.send(JSON.stringify({ type: 'listRooms' }))
    }
  }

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
      exitRoomToHome(bannerError, closedJoinCode, activeWs)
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
        if (activeWs === ws) {
          setConnected(false)
          setOptimisticAction(null)
          setPendingRaceAction(false)
        }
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
          if (leavingJoinCodeRef.current && snapshot.public.joinCode === leavingJoinCodeRef.current) {
            return
          }
          if (snapshot.public.status === 'closed') {
            resetToHome(text.errors.roomClosed, snapshot.public.joinCode)
            return
          }
          setRoom(snapshot)
          setOptimisticAction(null)
          setPendingRaceAction(false)
          const self = snapshot.public.players.find((player) => player.playerId === snapshot.playerId)
          if (self?.displayName) setPlayerName((prev) => (prev === self.displayName ? prev : self.displayName))
          saveSession({ room: snapshot.public.joinCode, playerId: snapshot.playerId, playerName: self?.displayName ?? '', reconnectToken: snapshot.reconnectToken })
          setView((currentView) => (currentView === 'soundboard' ? 'soundboard' : 'room'))
          setError('')
        } else if (message.type === 'roomLeaderboard') {
          setLeaderboard(message.payload ?? [])
        } else if (message.type === 'roomChatHistory') {
          if (Array.isArray(message.payload)) setChatMessages(message.payload)
        } else if (message.type === 'roomChat') {
          const chatMsg = message.payload as RoomChatMessage
          if (chatMsg && chatMsg.id) {
            setChatMessages((prev) => (prev.some((m) => m.id === chatMsg.id) ? prev : [...prev.slice(-49), chatMsg]))
            const selfId = roomRef.current?.playerId ?? ''
            const isOwn = chatMsg.playerId === selfId
            playChatMessageSound(isOwn)
            setSeatChatBubbles((prev) => ({ ...prev, [chatMsg.playerId]: chatMsg }))
            window.setTimeout(() => {
              setSeatChatBubbles((prev) => {
                if (prev[chatMsg.playerId]?.id !== chatMsg.id) return prev
                const next = { ...prev }
                delete next[chatMsg.playerId]
                return next
              })
            }, 4200)
            if (!chatOpenRef.current && !isOwn) {
              setUnreadChatCount((count) => count + 1)
              setChatPopups((prev) => [...prev.slice(-2), chatMsg])
              window.setTimeout(() => {
                setChatPopups((prev) => prev.filter((item) => item.id !== chatMsg.id))
              }, 4300)
            }
          }
        } else if (message.type === 'soundboardUpdated') {
          if (Array.isArray(message.payload)) setSoundboardClips(message.payload)
        } else if (message.type === 'roomEmote' || message.type === 'roomSoundboard') {
          const item = message.payload as { id: string; playerId: string; displayName: string; emote?: string; clipId?: string; clipName?: string; clientPlayId?: string }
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
            const nowAt = Date.now()
            for (const [pendingId, createdAt] of pendingSoundboardClientIdsRef.current.entries()) {
              if (nowAt - createdAt > 30000) {
                pendingSoundboardClientIdsRef.current.delete(pendingId)
              }
            }
            const isOptimisticDuplicate = Boolean(item.clientPlayId && pendingSoundboardClientIdsRef.current.delete(item.clientPlayId))
            if (!isOptimisticDuplicate) {
              const audioUrl = `${apiBaseUrl}/api/soundboard/${item.clipId}/audio`
              const clipMeta = soundboardClipsRef.current.find((clip) => clip.id === item.clipId)
              void playSoundboardClip(item.clipId, audioUrl, clipMeta?.volumePercent ?? 100, item.playerId)
            }
          }
          setFloatingReactions((prev) => [...prev.slice(-14), reaction])
          window.setTimeout(() => {
            setFloatingReactions((prev) => prev.filter((r) => r.id !== reaction.id))
          }, 2750)
        } else if (message.type === 'turnTimeout') {
          playTurnTimeoutSound()
        } else if (message.type === 'inheritanceResolved') {
          const result = message.payload as InheritanceResult
          if (result && result.id) {
            const selfId = roomRef.current?.playerId ?? ''
            const isSelfWinner = Boolean(selfId && result.winnerPlayerId === selfId)
            setWarisanNotice(result)
            playWarisanWinSound(result.wonBySubmission, isSelfWinner)
            window.setTimeout(() => {
              setWarisanNotice((current) => (current?.id === result.id ? null : current))
            }, 2850)
          }
        } else if (message.type === 'actionRejected') {
          setOptimisticAction(null)
          setPendingRaceAction(false)
          setPendingStopShuffle(false)
          suppressedServerSoundRef.current = null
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
          const closeNotice = message.payload?.reason === 'inactive' ? text.errors.roomInactiveClosed : text.errors.roomClosed
          resetToHome(closeNotice, closedCode)
        } else if (message.type === 'playerKicked') {
          resetToHome(text.errors.playerKicked, roomRef.current?.public.joinCode)
        } else if (message.type === 'roomLeft') {
          leavingJoinCodeRef.current = null
          const leftCode = typeof message.payload?.joinCode === 'string' ? message.payload.joinCode : roomRef.current?.public.joinCode
          resetToHome('', leftCode)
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
    leavingJoinCodeRef.current = null
    send('createRoom', { playerName, deckCount: Number(deckCount || 0), idleTimeoutSeconds: Number(idleTimeoutSeconds || 0), loseOnLastCardTwo, hostSpectator })
  }

  function joinRoom(roomCode = joinCode) {
    if (!playerName.trim() || !roomCode.trim()) return setError(text.errors.joinFieldsRequired)
    leavingJoinCodeRef.current = null
    send('joinRoom', { joinCode: roomCode, playerName })
  }

  function leaveRoom() {
    const currentCode = roomRef.current?.public.joinCode
    leavingJoinCodeRef.current = currentCode ?? null
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'leaveRoom' }))
    }
    exitRoomToHome('', currentCode, socket)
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

  const displayRoom = useMemo<PrivateRoomState | null>(() => {
    if (!room || !optimisticAction) return room
    const pub = room.public
    const round = pub.round
    if (
      !round
      || pub.roomId !== optimisticAction.roomId
      || round.roundNumber !== optimisticAction.roundNumber
      || pub.status !== 'inRound'
      || round.phase !== 'playing'
    ) {
      return room
    }

    const playerIds = pub.players.map((p) => p.playerId)
    if (optimisticAction.kind === 'play') {
      const removedSet = new Set(optimisticAction.cardIds)
      const nextHand = room.hand.filter((card) => !removedSet.has(card.id))
      const selfPlayableLeft = nextHand.filter((card) => card.playable !== false).length
      const nextPlayers = pub.players.map((player) => (
        player.playerId === room.playerId
          ? { ...player, cardCount: Math.max(0, nextHand.length) }
          : player
      ))
      const passedSet = new Set(round.passedPlayerIds)
      const predictedNext = nextPlayer(playerIds, room.playerId, (id) => {
        const target = nextPlayers.find((p) => p.playerId === id)
        if (!target || target.spectatorOnly || target.roundStatus !== 'active' || passedSet.has(id)) return false
        return id === room.playerId ? selfPlayableLeft > 0 : target.cardCount > 0
      })
      return {
        ...room,
        hand: nextHand,
        public: {
          ...pub,
          players: nextPlayers,
          round: {
            ...round,
            lastPlay: optimisticAction.play,
            leadPlayerId: room.playerId,
            activePlayerId: predictedNext ?? round.activePlayerId,
            turnMode: 'respond'
          }
        }
      }
    }

    const nextPassedIds = round.passedPlayerIds.includes(room.playerId)
      ? round.passedPlayerIds
      : [...round.passedPlayerIds, room.playerId]
    const passedSet = new Set(nextPassedIds)
    const predictedNext = nextPlayer(playerIds, room.playerId, (id) => {
      const target = pub.players.find((p) => p.playerId === id)
      return Boolean(target && !target.spectatorOnly && target.roundStatus === 'active' && !passedSet.has(id) && target.cardCount > 0)
    })
    return {
      ...room,
      public: {
        ...pub,
        round: {
          ...round,
          passedPlayerIds: nextPassedIds,
          activePlayerId: predictedNext ?? round.activePlayerId
        }
      }
    }
  }, [room, optimisticAction])

  const publicRoom = displayRoom?.public
  const currentPlayer = publicRoom?.players.find((player) => player.playerId === displayRoom?.playerId)
  const isHost = currentPlayer?.isHost ?? false
  const isHostSpectator = Boolean(currentPlayer?.spectatorOnly)
  const isPaused = Boolean(publicRoom?.round?.paused)
  const isLoser = publicRoom?.round?.loserPlayerId === displayRoom?.playerId
  const designatedLoser = publicRoom?.round?.loserPlayerId
    ? publicRoom.players.find((player) => player.playerId === publicRoom.round?.loserPlayerId) ?? null
    : null
  const isLoserShufflerAvailable = Boolean(
    publicRoom?.status === 'betweenRounds'
    && designatedLoser
    && designatedLoser.online
    && !designatedLoser.spectatorOnly
  )
  const shufflerCandidateName = isLoserShufflerAvailable ? (designatedLoser?.displayName ?? null) : null
  const canStartNextRound = Boolean(
    publicRoom?.status === 'betweenRounds'
      ? (isLoserShufflerAvailable ? isLoser : isHost)
      : isHost
  )
  const inBombWindow = publicRoom?.round?.phase === 'bombWindow'
  const inInheritance = publicRoom?.round?.phase === 'inheritance'
  const bombWindowKey = inBombWindow && publicRoom?.round?.bombWindowDeadline
    ? `${publicRoom.roomId}:${publicRoom.round.roundNumber}:${publicRoom.round.bombWindowDeadline}`
    : null
  const isTurn = !isHostSpectator && !isPaused && !optimisticAction && publicRoom?.round?.activePlayerId === displayRoom?.playerId && !inBombWindow && !inInheritance
  const hasSubmittedInheritance = Boolean(displayRoom?.playerId && publicRoom?.round?.inheritanceSubmittedIds?.includes(displayRoom.playerId))
  const hasPassedInheritance = Boolean(displayRoom?.playerId && publicRoom?.round?.inheritancePassedIds?.includes(displayRoom.playerId))
  const canSetorInheritance = Boolean(
    !isHostSpectator
    && !isPaused
    && inInheritance
    && currentPlayer?.roundStatus === 'active'
    && publicRoom?.round?.leadPlayerId !== displayRoom?.playerId
    && !hasSubmittedInheritance
    && !hasPassedInheritance
  )
  const canBombNow = Boolean(!isHostSpectator && !isPaused && inBombWindow && currentPlayer?.roundStatus === 'active' && publicRoom?.round?.leadPlayerId !== displayRoom?.playerId && hasBomb(displayRoom?.hand ?? []))
  const showBombPrompt = Boolean(canBombNow && bombWindowKey && declinedBombKey !== bombWindowKey)
  const canPlay = !isHostSpectator && !isPaused && !optimisticAction && !pendingRaceAction && ((isTurn && currentPlayer?.roundStatus === 'active') || canBombNow || canSetorInheritance)
  const canQueueSkip = Boolean(
    !isHostSpectator
    && !isPaused
    && !optimisticAction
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
  const willStartFreshDeal = Boolean(
    currentRoundKey
    && publicRoom?.status === 'inRound'
    && !animatedRoundsRef.current.has(currentRoundKey)
    && !publicRoom.round?.lastPlay
    && (publicRoom.round?.playHistory.length ?? 0) === 0
    && (publicRoom.round?.finishedOrder.length ?? 0) === 0
    && (publicRoom.round?.passedPlayerIds.length ?? 0) === 0
    && ((displayRoom?.hand.length ?? 0) > 0 || isHostSpectator)
  )
  const isDealing = Boolean((currentRoundKey && dealingState?.key === currentRoundKey) || willStartFreshDeal)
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
    if (!isHost && roomSettingsOpen) setRoomSettingsOpen(false)
  }, [isHost, roomSettingsOpen])

  useEffect(() => {
    if (!room) {
      prevSnapshotRef.current = null
      if (bombModalTimerRef.current !== null) {
        window.clearTimeout(bombModalTimerRef.current)
        bombModalTimerRef.current = null
      }
      setDealingState(null)
      setPokerFireBurst(null)
      setBombBlast(null)
      setWarisanNotice(null)
      setRoundResultModalOpen(false)
    setPendingStopShuffle(false)
      setLeaderboardDrawerOpen(false)
      return
    }
    preloadHandCardVoices(room.hand)
    if (room.public.round?.phase === 'bombWindow') {
      preloadBombCardVoices()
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
    const selfInRoom = pub.players.find((p) => p.playerId === room.playerId)
    const selfIsTvSpectator = Boolean(selfInRoom?.spectatorOnly)
    const playerTurnActive = !selfIsTvSpectator && round?.phase === 'playing' && round?.activePlayerId === room.playerId && selfInRoom?.roundStatus === 'active'

    const prev = prevSnapshotRef.current
    const cameFromInteractiveShuffle = Boolean(prev && prev.roomId === pub.roomId && prev.status === 'shuffling' && pub.status === 'inRound')

    if (pub.status !== 'shuffling') {
      setPendingStopShuffle(false)
    }

    let triggeredFreshDeal = false
    if (roundKey && pub.status === 'inRound' && !animatedRoundsRef.current.has(roundKey)) {
      animatedRoundsRef.current.add(roundKey)
      if (!round?.lastPlay && playCount === 0 && round?.finishedOrder.length === 0 && passedCount === 0 && (room.hand.length > 0 || selfIsTvSpectator)) {
        triggeredFreshDeal = true
        setSelectedCards([])
        const leadMs = cameFromInteractiveShuffle ? 140 : SHUFFLE_LEAD_MS
        setDealingState({
          key: roundKey,
          cardCount: room.hand.length > 0 ? room.hand.length : 12,
          openingTurn: Boolean(playerTurnActive),
          stage: cameFromInteractiveShuffle ? 'dealing' : 'shuffling',
          leadMs
        })
      }
    }

    if (prev && prev.roomId === pub.roomId) {
      if (roundNum !== prev.roundNumber) {
        if (bombModalTimerRef.current !== null) {
          window.clearTimeout(bombModalTimerRef.current)
          bombModalTimerRef.current = null
        }
        setSelectedCards([])
        setPokerFireBurst(null)
        setBombBlast(null)
        setFinalCardReveal(null)
        setWarisanNotice(null)
      } else {
        const selectableIds = new Set(room.hand.filter((card) => card.playable !== false).map((card) => card.id))
        setSelectedCards((prevSelected) => {
          const next = prevSelected.filter((id) => selectableIds.has(id))
          return next.length === prevSelected.length ? prevSelected : next
        })
      }
      let actionSoundPlayed = false
      let bombTriggeredThisUpdate = false
      const hasNewPlay = roundNum === prev.roundNumber
        ? playCount > prev.playCount || Boolean(playedAt && playedAt !== prev.playedAt)
        : playCount > 0
      if (hasNewPlay && latestPlay) {
        if (!latestPlay.inheritanceWin) {
          setWarisanNotice(null)
        }
        const isBomb = Boolean(latestPlay.combination.isBomb)
        const isPoker = !isBomb && latestPlay.combination.highRank === '2'
        const latestCardKey = [...latestPlay.cards.map((c) => c.id)].sort().join(',')
        const suppressed = suppressedServerSoundRef.current
        const isOptimisticConfirmed = Boolean(
          suppressed
          && suppressed.kind === 'play'
          && latestPlay.playerId === room.playerId
          && suppressed.cardKey === latestCardKey
          && Date.now() - suppressed.at < 3500
        )
        if (isOptimisticConfirmed) {
          suppressedServerSoundRef.current = null
        }
        if (isBomb) {
          bombTriggeredThisUpdate = true
          const victimId = latestPlay.bombedPlayerId ?? round?.loserPlayerId ?? ''
          const bomberName = pub.players.find((p) => p.playerId === latestPlay.playerId)?.displayName ?? 'Pemain'
          const victimName = pub.players.find((p) => p.playerId === victimId)?.displayName ?? 'Pemain'
          const blastKey = `${pub.roomId}:${roundNum}:${latestPlay.playedAt}`
          setBombBlast({
            key: blastKey,
            bomberName,
            victimName,
            isVictim: victimId === room.playerId,
            cards: latestPlay.cards
          })
          window.setTimeout(() => {
            setBombBlast((current) => (current?.key === blastKey ? null : current))
          }, 3200)
          playBombExplosionSound()
        } else if (isPoker && !isOptimisticConfirmed) {
          const burstKey = `${roundNum}-${latestPlay.playerId}-${latestCardKey}`
          setPokerFireBurst({ key: burstKey, cards: latestPlay.cards, playerId: latestPlay.playerId, playedAt: latestPlay.playedAt })
          window.setTimeout(() => {
            setPokerFireBurst((current) => (current?.key === burstKey ? null : current))
          }, 4200)
          playPokerFireSfx()
        }
        if (!isOptimisticConfirmed) {
          const isOpponentPoker = isPoker && latestPlay.playerId !== room.playerId
          if (isOpponentPoker) {
            playPokerGrandSound()
          } else if (!isPoker && !isBomb) {
            playCardsPlayedSound(false)
          } else if (isPoker) {
            playCardsPlayedSound(false)
          }
          announceCardCombination(latestPlay.combination, isBomb ? 0.02 : 0.035)
        }
        actionSoundPlayed = true
      } else if (roundNum === prev.roundNumber && passedCount > prev.passedCount) {
        const suppressed = suppressedServerSoundRef.current
        const isOptimisticPass = Boolean(suppressed && suppressed.kind === 'pass' && Date.now() - suppressed.at < 3500)
        if (isOptimisticPass) {
          suppressedServerSoundRef.current = null
        } else {
          playPassSound()
        }
        actionSoundPlayed = true
      }

      if (pub.status !== 'betweenRounds') {
        if (bombModalTimerRef.current !== null) {
          window.clearTimeout(bombModalTimerRef.current)
          bombModalTimerRef.current = null
        }
        setRoundResultModalOpen(false)
        setFinalCardReveal(null)
        setPendingStopShuffle(false)
      }
      if (pub.status === 'betweenRounds' && prev.status === 'inRound') {
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'getRoomLeaderboard' }))
        }
        const endedByBomb = round?.winnerReason === 'bombed'
        const finalPlay = !endedByBomb ? (latestPlay ?? history[history.length - 1] ?? null) : null
        if (endedByBomb && !bombTriggeredThisUpdate) {
          const bombEntry = [...history].reverse().find((entry) => entry.combination.isBomb || entry.bombedPlayerId)
          const victimId = bombEntry?.bombedPlayerId ?? round?.loserPlayerId ?? ''
          const bomberName = pub.players.find((p) => p.playerId === bombEntry?.playerId)?.displayName ?? 'Pemain'
          const victimName = pub.players.find((p) => p.playerId === victimId)?.displayName ?? 'Pemain'
          const blastKey = `${pub.roomId}:${roundNum}:bombed`
          setBombBlast({
            key: blastKey,
            bomberName,
            victimName,
            isVictim: victimId === room.playerId,
            cards: bombEntry?.cards ?? []
          })
          window.setTimeout(() => {
            setBombBlast((current) => (current?.key === blastKey ? null : current))
          }, 3200)
          playBombExplosionSound()
          if (bombEntry?.combination) {
            announceCardCombination(bombEntry.combination, 0.02)
          }
        }
        const fanfareDelay = endedByBomb
          ? getPostCardVoiceDelay(1.9, 1.48)
          : finalPlay
            ? getPostCardVoiceDelay(1.18, 0.95)
            : (hasNewPlay ? getPostCardVoiceDelay(0.88, 0.1) : 0.1)
        const isLoser = !selfIsTvSpectator && round?.loserPlayerId === room.playerId
        const isWinner = selfIsTvSpectator || round?.finishedOrder.includes(room.playerId) || Boolean(round?.autoWinnerIds.includes(room.playerId))
        if (!selfIsTvSpectator && (isLoser || !isWinner)) {
          playRoundLoseSound(fanfareDelay)
        } else {
          playRoundCompleteSound(true, fanfareDelay)
        }
        if (bombModalTimerRef.current !== null) {
          window.clearTimeout(bombModalTimerRef.current)
          bombModalTimerRef.current = null
        }
        if (endedByBomb) {
          setFinalCardReveal(null)
          bombModalTimerRef.current = window.setTimeout(() => {
            bombModalTimerRef.current = null
            setRoundResultModalOpen(true)
          }, 1950)
        } else if (finalPlay) {
          const finalPlayerName = pub.players.find((p) => p.playerId === finalPlay.playerId)?.displayName ?? 'Pemain'
          setFinalCardReveal({
            key: `${pub.roomId}:${roundNum}:${finalPlay.playedAt}`,
            play: finalPlay,
            playerName: finalPlayerName,
            isLastTwoLoss: round?.winnerReason === 'last-card-two'
          })
          bombModalTimerRef.current = window.setTimeout(() => {
            bombModalTimerRef.current = null
            setFinalCardReveal(null)
            setRoundResultModalOpen(true)
          }, 1750)
        } else {
          setFinalCardReveal(null)
          setRoundResultModalOpen(true)
        }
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
        setOptimisticAction({
          kind: 'pass',
          roomId: pub.roomId,
          roundNumber: round.roundNumber,
          submittedAt: Date.now()
        })
        suppressedServerSoundRef.current = { kind: 'pass', at: Date.now() }
        playPassSound()
        send('pass')
      }
    }
  }, [room, queuedSkip, isDealing])

  useEffect(() => {
    if (!dealingState) return
    const { key, cardCount, leadMs } = dealingState
    const shuffleLeadMs = leadMs
    const stepMs = Math.min(48, Math.max(18, Math.floor(960 / Math.max(cardCount, 1))))
    const staggerSpanMs = Math.max(0, cardCount - 1) * stepMs
    const totalDurationMs = shuffleLeadMs + staggerSpanMs + 420

    if (shuffleLeadMs >= 600) {
      playShuffleRiffleSound()
    }

    const soundCount = Math.min(cardCount, 18)
    const timers: number[] = []
    if (shuffleLeadMs >= 600) {
      timers.push(window.setTimeout(() => {
        setDealingState((current) => (current && current.key === key ? { ...current, stage: 'dealing' } : current))
      }, shuffleLeadMs - 30))
    }

    for (let index = 0; index < soundCount; index += 1) {
      const delay = shuffleLeadMs + (soundCount <= 1 ? 0 : Math.round((index / (soundCount - 1)) * staggerSpanMs))
      timers.push(window.setTimeout(() => playDealSound(index), delay))
    }

    timers.push(window.setTimeout(() => {
      setDealingState(null)
      const latest = roomRef.current
      const latestRound = latest?.public.round
      const myStatus = latest?.public.players.find((p) => p.playerId === latest?.playerId)?.roundStatus
      const isMyTurnNow = Boolean(
        latest
        && latest.public.status === 'inRound'
        && latestRound?.phase === 'playing'
        && !latestRound.paused
        && latestRound.activePlayerId === latest.playerId
        && myStatus === 'active'
      )
      if (isMyTurnNow) {
        playYourTurnSound(0.04)
      }
    }, totalDurationMs))
    return () => {
      for (const timerId of timers) window.clearTimeout(timerId)
    }
  }, [dealingState?.key])

  useEffect(() => {
    if (!activeTurnSplashKey) {
      if (isDealing || !isTurn || isPaused || publicRoom?.status !== 'inRound') {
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
  }, [activeTurnSplashKey, isDealing, isTurn, isPaused, publicRoom?.status, turnSplashMode])

  function handleToggleMutePlayerSoundboard(targetPlayerId: string) {
    const next = toggleMutedSoundboardPlayer(targetPlayerId)
    setMutedSoundboardIds(next)
    if (next.includes(targetPlayerId)) {
      stopActiveSoundboardClip(targetPlayerId)
    }
  }

  function toggleSound() {
    const nextMuted = !soundMuted
    setSoundMuted(nextMuted)
    setSoundMutedState(nextMuted)
  }

  function toggleCardVoice() {
    const nextEnabled = !cardVoiceEnabled
    setCardVoiceEnabled(nextEnabled)
    setCardVoiceEnabledState(nextEnabled)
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

  function toggleSnowfall() {
    setSnowfallEnabled((prev) => {
      const next = !prev
      try {
        window.localStorage.setItem('pokeran:snowfall', next ? '1' : '0')
      } catch {
        // ignore storage errors
      }
      return next
    })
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

  let pageContent: ReactNode = null

  if (view === 'soundboard') {
    pageContent = (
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
  } else if (view === 'home') {
    pageContent = (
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
              <label className="checkbox"><input type="checkbox" checked={hostSpectator} onChange={(event) => setHostSpectator(event.target.checked)} /> {text.home.hostSpectatorMode}</label>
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
            cardVoiceEnabled={cardVoiceEnabled}
            volume={soundVolume}
            bgmEnabled={bgmEnabled}
            bgmVolume={bgmVolume}
            snowfallEnabled={snowfallEnabled}
            onToggleMuted={toggleSound}
            onToggleCardVoice={toggleCardVoice}
            onChangeVolume={changeSoundVolume}
            onToggleBgm={toggleBgm}
            onChangeBgmVolume={changeBgmVolume}
            onToggleSnowfall={toggleSnowfall}
            onClose={() => setSettingsOpen(false)}
          />
        )}
      </main>
    )
  } else if (publicRoom && room && displayRoom) {
    const isInRound = publicRoom.status === 'inRound' && Boolean(publicRoom.round)
    const holdRoundEndTable = Boolean(
      publicRoom.status === 'betweenRounds'
      && publicRoom.round
      && !roundResultModalOpen
      && (finalCardReveal || (publicRoom.round.winnerReason === 'bombed' && bombBlast))
    )

    pageContent = (
    <>
      <main className={`shell room-shell ${isInRound ? 'in-round' : ''} ${bombBlast ? 'bomb-blast-active' : ''}`}>
      <header className="topbar">
        <div>
          <p className="eyebrow">{text.room.eyebrow}</p>
          <h2>{publicRoom.displayName}</h2>
          <div className="room-submeta">
            <span className="room-code">{text.room.code(publicRoom.joinCode)}</span>
            {isHost ? (
              <button
                type="button"
                className="room-name-chip room-config-chip"
                onClick={() => setRoomSettingsOpen(true)}
                title={text.room.roomConfigTitle}
              >
                <span>⚙ {text.room.roomConfigSummary(publicRoom.settings.deckCount, publicRoom.settings.idleTimeoutSeconds)}</span>
              </button>
            ) : (
              <span className="room-code room-config-readonly">
                {text.room.roomConfigSummary(publicRoom.settings.deckCount, publicRoom.settings.idleTimeoutSeconds)}
              </span>
            )}
            {publicRoom.pendingSettings && (
              <span className="room-pending-chip">
                {text.room.roomConfigPendingBadge(publicRoom.pendingSettings.deckCount, publicRoom.pendingSettings.idleTimeoutSeconds)}
              </span>
            )}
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
          <button
            ref={burgerButtonRef}
            type="button"
            className={`ghost-button burger-menu-btn ${roomMenuOpen ? 'active' : ''}`}
            aria-expanded={roomMenuOpen}
            aria-label={text.room.menuTitle}
            onClick={() => setRoomMenuOpen((prev) => !prev)}
          >
            <BurgerIcon />
            <span>{text.room.menuButton}</span>
            {unreadChatCount > 0 && <span className="chat-unread-pill">{unreadChatCount > 9 ? '9+' : unreadChatCount}</span>}
          </button>
        </div>
      </header>
      {error && <div className="error-banner">{error}</div>}
      {publicRoom.status === 'lobby' && (
        <Lobby
          room={publicRoom}
          isHost={isHost}
          isHostSpectator={isHostSpectator}
          currentPlayerId={room.playerId}
          mutedSoundboardIds={mutedSoundboardIds}
          seatChatBubbles={seatChatBubbles}
          onToggleMuteSoundboard={handleToggleMutePlayerSoundboard}
          onStart={() => send('startShuffle')}
          onToggleHostSpectator={(nextSpectator) => send('setHostSpectatorMode', { spectatorOnly: nextSpectator })}
          onKickPlayer={(targetPlayerId) => send('kickPlayer', { targetPlayerId })}
          onTransferHost={(targetPlayerId) => send('transferHost', { targetPlayerId })}
        />
      )}
      {publicRoom.status === 'betweenRounds' && !holdRoundEndTable && (
        <BetweenRounds
          room={publicRoom}
          isHost={isHost}
          isHostSpectator={isHostSpectator}
          currentPlayerId={room.playerId}
          canStartNext={canStartNextRound}
          shufflerName={shufflerCandidateName}
          mutedSoundboardIds={mutedSoundboardIds}
          seatChatBubbles={seatChatBubbles}
          onToggleMuteSoundboard={handleToggleMutePlayerSoundboard}
          onStart={() => send('startShuffle')}
          onToggleHostSpectator={(nextSpectator) => send('setHostSpectatorMode', { spectatorOnly: nextSpectator })}
          onKickPlayer={(targetPlayerId) => send('kickPlayer', { targetPlayerId })}
          onTransferHost={(targetPlayerId) => send('transferHost', { targetPlayerId })}
          leaderboard={leaderboard}
        />
      )}
      {(publicRoom.status === 'inRound' || holdRoundEndTable) && publicRoom.round && (
        <GameTable
          room={publicRoom}
          privateState={displayRoom}
          isHost={isHost}
          selectedCards={selectedCards}
          setSelectedCards={setSelectedCards}
          canPlay={canPlay}
          canQueueSkip={canQueueSkip}
          queuedSkip={queuedSkip}
          isTurn={isTurn}
          isDealing={isDealing}
          dealStage={dealingState?.stage ?? 'shuffling'}
          dealLeadMs={dealingState?.leadMs ?? SHUFFLE_LEAD_MS}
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
          warisanNotice={warisanNotice}
          finalCardReveal={finalCardReveal}
          onSkipFinalReveal={() => {
            if (bombModalTimerRef.current !== null) {
              window.clearTimeout(bombModalTimerRef.current)
              bombModalTimerRef.current = null
            }
            setFinalCardReveal(null)
            setRoundResultModalOpen(true)
          }}
          soundboardClips={soundboardClips}
          clipVolumes={clipVolumes}
          mutedSoundboardIds={mutedSoundboardIds}
          seatChatBubbles={seatChatBubbles}
          isPaused={isPaused}
          onToggleMuteSoundboard={handleToggleMutePlayerSoundboard}
          onPauseResume={() => send(isPaused ? 'resumeGame' : 'pauseGame')}
          onSendEmote={(emote) => send('sendEmote', { emote })}
          onPlaySoundboard={(clipId, clipName) => {
            const clientPlayId =
              typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : `sb-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
            if (!mutedSoundboardIds.includes(room.playerId)) {
              const clipMeta = soundboardClips.find((clip) => clip.id === clipId)
              const nowAt = Date.now()
              for (const [pendingId, createdAt] of pendingSoundboardClientIdsRef.current.entries()) {
                if (nowAt - createdAt > 30000) {
                  pendingSoundboardClientIdsRef.current.delete(pendingId)
                }
              }
              pendingSoundboardClientIdsRef.current.set(clientPlayId, nowAt)
              void playSoundboardClip(clipId, `${apiBaseUrl}/api/soundboard/${clipId}/audio`, clipMeta?.volumePercent ?? 100, room.playerId)
            }
            send('playSoundboard', { clipId, clipName, clientPlayId })
          }}
          onChangeClipVolume={(clipId, vol) => void handleClipVolumeChange(clipId, vol)}
          onDeleteSoundboard={(clipId) => void handleDeleteSoundboardItem(clipId)}
          onOpenSoundboardUpload={() => setView('soundboard')}
          onKickPlayer={(targetPlayerId) => send('kickPlayer', { targetPlayerId })}
          onTransferHost={(targetPlayerId) => send('transferHost', { targetPlayerId })}
          onToggleQueueSkip={() => {
            setQueuedSkip((prev) => {
              const next = !prev
              if (next) setSelectedCards([])
              return next
            })
          }}
          onClearQueuedSkip={() => setQueuedSkip(false)}
          onPlay={() => {
            if (!room || !room.public.round || selectedCards.length === 0) return
            if (inBombWindow || inInheritance) {
              if (pendingRaceAction) return
              setPendingRaceAction(true)
              playCardSelectSound()
              setQueuedSkip(false)
              send('playCards', { cardIds: selectedCards })
              setSelectedCards([])
              return
            }

            if (isTurn && currentPlayer?.roundStatus === 'active') {
              const cardById = new Map(room.hand.map((card) => [card.id, card]))
              const chosenCards = selectedCards
                .map((id) => cardById.get(id))
                .filter((card): card is Card => Boolean(card && card.playable !== false))
              if (chosenCards.length === selectedCards.length) {
                const previousCombo = room.public.round.turnMode === 'respond'
                  ? (room.public.round.lastPlay?.combination ?? null)
                  : null
                const combination = evaluateCombination(chosenCards, previousCombo)
                const isLegal = Boolean(
                  combination
                  && !combination.isBomb
                  && (!previousCombo || canBeat(previousCombo, combination))
                )
                if (isLegal && combination) {
                  const sortedCardKey = [...selectedCards].sort().join(',')
                  const playedAt = Date.now()
                  const optimisticPlay: PlayRecord = {
                    playerId: room.playerId,
                    cards: chosenCards,
                    combination,
                    playedAt
                  }
                  setOptimisticAction({
                    kind: 'play',
                    roomId: room.public.roomId,
                    roundNumber: room.public.round.roundNumber,
                    cardIds: selectedCards,
                    cardKey: sortedCardKey,
                    play: optimisticPlay,
                    submittedAt: playedAt
                  })
                  suppressedServerSoundRef.current = { kind: 'play', cardKey: sortedCardKey, at: playedAt }
                  if (combination.highRank === '2') {
                    const burstKey = `${room.public.round.roundNumber}-${room.playerId}-${sortedCardKey}`
                    setPokerFireBurst({ key: burstKey, cards: chosenCards, playerId: room.playerId, playedAt })
                    window.setTimeout(() => {
                      setPokerFireBurst((current) => (current?.key === burstKey ? null : current))
                    }, 4200)
                    playPokerFireSfx()
                  }
                  playCardsPlayedSound(false)
                  announceCardCombination(combination, 0.035)
                }
              }
            }

            setQueuedSkip(false)
            send('playCards', { cardIds: selectedCards })
            setSelectedCards([])
          }}
          onPass={() => {
            if (!room || !room.public.round) return
            if (inInheritance) {
              if (pendingRaceAction) return
              setPendingRaceAction(true)
              setQueuedSkip(false)
              send('pass')
              return
            }
            if (isTurn && currentPlayer?.roundStatus === 'active' && !inBombWindow && room.public.round.lastPlay) {
              const nowAt = Date.now()
              setOptimisticAction({
                kind: 'pass',
                roomId: room.public.roomId,
                roundNumber: room.public.round.roundNumber,
                submittedAt: nowAt
              })
              suppressedServerSoundRef.current = { kind: 'pass', at: nowAt }
              playPassSound()
              setQueuedSkip(false)
              setSelectedCards([])
              send('pass')
              return
            }
            setQueuedSkip(false)
            send('pass')
          }}
        />
      )}
      </main>
      {publicRoom.status === 'betweenRounds' && roundResultModalOpen && publicRoom.round && (
        <RoundResultModal
          room={publicRoom}
          currentPlayerId={room.playerId}
          canStartNext={canStartNextRound}
          shufflerName={shufflerCandidateName}
          onClose={() => setRoundResultModalOpen(false)}
          onStartNext={() => { setRoundResultModalOpen(false); send('startShuffle') }}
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
          cardVoiceEnabled={cardVoiceEnabled}
          volume={soundVolume}
          bgmEnabled={bgmEnabled}
          bgmVolume={bgmVolume}
          snowfallEnabled={snowfallEnabled}
          currentPlayerName={currentPlayer?.displayName}
          onRenamePlayer={(nextName) => send('renamePlayer', { name: nextName })}
          onToggleMuted={toggleSound}
          onToggleCardVoice={toggleCardVoice}
          onChangeVolume={changeSoundVolume}
          onToggleBgm={toggleBgm}
          onChangeBgmVolume={changeBgmVolume}
          onToggleSnowfall={toggleSnowfall}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {roomMenuOpen && (
        <RoomMenuOverlay
          room={publicRoom}
          anchorRef={burgerButtonRef}
          isHost={isHost}
          isHostSpectator={isHostSpectator}
          isPaused={isPaused}
          inviteCopied={inviteCopied}
          unreadChatCount={unreadChatCount}
          onClose={() => setRoomMenuOpen(false)}
          onOpenSoundboard={() => { setRoomMenuOpen(false); setView('soundboard') }}
          onOpenSettings={() => { setRoomMenuOpen(false); setSettingsOpen(true) }}
          onOpenRoomSettings={() => { setRoomMenuOpen(false); setRoomSettingsOpen(true) }}
          onCopyInvite={copyInviteLink}
          onOpenChat={() => {
            setRoomMenuOpen(false)
            setChatOpen(true)
            setUnreadChatCount(0)
            setChatPopups([])
          }}
          onOpenLeaderboard={() => {
            setRoomMenuOpen(false)
            send('getRoomLeaderboard')
            setLeaderboardDrawerOpen(true)
          }}
          onTogglePause={() => {
            setRoomMenuOpen(false)
            send(isPaused ? 'resumeGame' : 'pauseGame')
          }}
          onToggleHostSpectator={() => {
            setRoomMenuOpen(false)
            send('setHostSpectatorMode', { spectatorOnly: !isHostSpectator })
          }}
          onRestartRound={() => {
            setRoomMenuOpen(false)
            send('restartRound')
          }}
          onLeaveRoom={() => {
            setRoomMenuOpen(false)
            leaveRoom()
          }}
          onCloseRoom={() => {
            setRoomMenuOpen(false)
            send('closeRoom')
          }}
        />
      )}
      {isHost && roomSettingsOpen && (
        <RoomSettingsModal
          room={publicRoom}
          onApply={(nextDeckCount, nextIdleSeconds, applyNow) => {
            send('updateRoomSettings', {
              deckCount: nextDeckCount,
              idleTimeoutSeconds: nextIdleSeconds,
              applyNow
            })
            setRoomSettingsOpen(false)
          }}
          onClose={() => setRoomSettingsOpen(false)}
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
      {isInRound && turnSplash && !warisanNotice && (
        <div className="your-turn-screen-overlay" key={turnSplash.key} aria-hidden="true">
          <div className="your-turn-screen-card">
            <span className="your-turn-screen-kicker">{publicRoom.displayName}</span>
            <strong>{text.room.yourTurnCallout}</strong>
            <span className="your-turn-screen-mode">{turnSplash.mode}</span>
          </div>
        </div>
      )}
      {isInRound && warisanNotice && !bombBlast && (
        <WarisanResolvedOverlay
          result={warisanNotice}
          isSelfWinner={warisanNotice.winnerPlayerId === room.playerId}
          key={warisanNotice.id}
        />
      )}
      {bombBlast && <BombExplosionOverlay blast={bombBlast} key={bombBlast.key} />}
      {publicRoom.status === 'shuffling' && (
        <ShuffleStageOverlay
          room={publicRoom}
          currentPlayerId={room.playerId}
          isHost={isHost}
          soundMuted={soundMuted}
          pendingStop={pendingStopShuffle}
          onToggleSound={toggleSound}
          onStopShuffle={() => {
            if (pendingStopShuffle) return
            setPendingStopShuffle(true)
            send('stopShuffle')
          }}
        />
      )}
      <RoomChatWidget
        room={publicRoom}
        currentPlayerId={room.playerId}
        isSpectatorChatMode={Boolean(
          isInRound && !isHostSpectator && (currentPlayer?.roundStatus === 'finished' || currentPlayer?.roundStatus === 'autoWinner' || currentPlayer?.roundStatus === 'waiting')
        )}
        messages={chatMessages}
        popups={chatPopups}
        open={chatOpen}
        unreadCount={unreadChatCount}
        onOpen={() => {
          setChatOpen(true)
          setUnreadChatCount(0)
          setChatPopups([])
        }}
        onClose={() => setChatOpen(false)}
        onSendMessage={(msgText) => send('sendChat', { text: msgText })}
      />
      {isInRound && !isHostSpectator && currentPlayer?.afk && currentPlayer.roundStatus === 'active' && !isPaused && (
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
    </>
    )
  }

  return (
    <>
      <ChristmasSnowfall enabled={snowfallEnabled} />
      {pageContent}
      {!loaderDismissed && (
        <GameLoadingOverlay
          progress={assetProgress}
          onSkip={() => {
            unlockAudio()
            setLoaderDismissed(true)
          }}
        />
      )}
    </>
  )
}

function GameLoadingOverlay({
  progress,
  onSkip
}: {
  progress: GameAssetProgress
  onSkip: () => void
}) {
  const stageText = progress.stage === 'ready'
    ? text.loader.stageReady
    : progress.stage === 'voices'
      ? text.loader.stageVoices
      : progress.stage === 'audio'
        ? text.loader.stageAudio
        : text.loader.stageVisuals
  const loadedMb = (progress.loadedBytes / (1024 * 1024)).toFixed(2)

  return (
    <div className="game-loader-overlay" role="status" aria-live="polite">
      <div className="game-loader-card">
        <div className="game-loader-emblem" aria-hidden="true">
          <span>♠</span>
          <span>♥</span>
          <span>♦</span>
          <span>♣</span>
        </div>
        <p className="eyebrow game-loader-eyebrow">{text.loader.eyebrow}</p>
        <h1 className="game-loader-title">
          Poker<span>an</span>
        </h1>
        <p className="game-loader-stage">
          {progress.fromCache && progress.loaded > 0 ? text.loader.fromCacheNote : stageText}
        </p>
        <div className="game-loader-bar-track" aria-hidden="true">
          <div className="game-loader-bar-fill" style={{ width: `${progress.percent}%` }} />
        </div>
        <div className="game-loader-telemetry">
          <span>{text.loader.assetCount(progress.loaded, progress.total, loadedMb)}</span>
          <strong>{progress.percent}%</strong>
        </div>
        <button type="button" className="ghost-button game-loader-skip" onClick={onSkip}>
          {text.loader.skipButton}
        </button>
      </div>
    </div>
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
  isHostSpectator,
  currentPlayerId,
  mutedSoundboardIds,
  seatChatBubbles,
  onToggleMuteSoundboard,
  onStart,
  onToggleHostSpectator,
  onKickPlayer,
  onTransferHost
}: {
  room: PublicRoomState
  isHost: boolean
  isHostSpectator: boolean
  currentPlayerId: string
  mutedSoundboardIds: string[]
  seatChatBubbles?: Record<string, RoomChatMessage>
  onToggleMuteSoundboard: (playerId: string) => void
  onStart: () => void
  onToggleHostSpectator: (spectatorOnly: boolean) => void
  onKickPlayer: (playerId: string) => void
  onTransferHost: (playerId: string) => void
}) {
  return (
    <section className="lobby-layout">
      <div className="panel welcome-card">
        <p className="eyebrow">{text.room.lobbyEyebrow}</p>
        <h1>{text.room.lobbyTitle}</h1>
        <p>{text.room.lobbyDescription}</p>
        {isHost && isHostSpectator && (
          <p className="tv-mode-note">{text.room.tvLobbyNotice}</p>
        )}
        {isHost && (
          <div className="welcome-actions">
            <button className="primary-button" onClick={onStart}>{text.room.shuffleStart}</button>
            <button
              type="button"
              className="ghost-button"
              onClick={() => onToggleHostSpectator(!isHostSpectator)}
            >
              {isHostSpectator ? text.room.joinAsPlayerButton : text.room.switchToTvModeButton}
            </button>
          </div>
        )}
      </div>
      <SeatGrid room={room} canKick={isHost} currentPlayerId={currentPlayerId} mutedSoundboardIds={mutedSoundboardIds} seatChatBubbles={seatChatBubbles} onToggleMuteSoundboard={onToggleMuteSoundboard} onKickPlayer={onKickPlayer} onTransferHost={onTransferHost} />
    </section>
  )
}

function BetweenRounds({
  room,
  isHost,
  isHostSpectator,
  currentPlayerId,
  canStartNext,
  shufflerName,
  mutedSoundboardIds,
  seatChatBubbles,
  onToggleMuteSoundboard,
  onStart,
  onToggleHostSpectator,
  onKickPlayer,
  onTransferHost,
  leaderboard
}: {
  room: PublicRoomState
  isHost: boolean
  isHostSpectator: boolean
  currentPlayerId: string
  canStartNext: boolean
  shufflerName: string | null
  mutedSoundboardIds: string[]
  seatChatBubbles?: Record<string, RoomChatMessage>
  onToggleMuteSoundboard: (playerId: string) => void
  onStart: () => void
  onToggleHostSpectator: (spectatorOnly: boolean) => void
  onKickPlayer: (playerId: string) => void
  onTransferHost: (playerId: string) => void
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
        {isHost && isHostSpectator && (
          <p className="tv-mode-note">{text.room.tvLobbyNotice}</p>
        )}
        <div className="welcome-actions">
          {canStartNext ? (
            <button className="primary-button" onClick={onStart}>{text.room.nextRoundButton}</button>
          ) : (
            <p className="muted">
              {shufflerName ? text.room.waitingLoserShuffle(shufflerName) : text.room.waitingHostRestart}
            </p>
          )}
          {isHost && (
            <button
              type="button"
              className="ghost-button"
              onClick={() => onToggleHostSpectator(!isHostSpectator)}
            >
              {isHostSpectator ? text.room.joinAsPlayerButton : text.room.switchToTvModeButton}
            </button>
          )}
        </div>
      </div>
      <div className="panel">
        <h3>{text.room.leaderboardTitle}</h3>
        {leaderboard.length ? <Leaderboard rows={leaderboard} /> : <p className="muted">{text.room.leaderboardEmpty}</p>}
        <RoundHandsReveal room={room} currentPlayerId={currentPlayerId} />
        <p className="eyebrow between-players-heading">{text.room.players}</p>
        <SeatGrid room={room} canKick={isHost} currentPlayerId={currentPlayerId} mutedSoundboardIds={mutedSoundboardIds} seatChatBubbles={seatChatBubbles} onToggleMuteSoundboard={onToggleMuteSoundboard} onKickPlayer={onKickPlayer} onTransferHost={onTransferHost} />
      </div>
    </section>
  )
}

function RoundResultModal({ room, currentPlayerId, canStartNext, shufflerName, onClose, onStartNext }: { room: PublicRoomState; currentPlayerId: string; canStartNext: boolean; shufflerName: string | null; onClose: () => void; onStartNext: () => void }) {
  const round = room.round
  if (!round) return null
  const loser = room.players.find((p) => p.playerId === round.loserPlayerId)
  const isSelfLoser = round.loserPlayerId === currentPlayerId
  const loserName = loser?.displayName ?? 'Pemain'
  const finalPlay = round.lastPlay ?? round.playHistory?.[round.playHistory.length - 1] ?? null
  const finalPlayAuthor = room.players.find((p) => p.playerId === finalPlay?.playerId)?.displayName ?? 'Pemain'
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

  const modal = (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="panel modal-card round-result-modal" role="dialog" aria-modal="true" aria-labelledby="round-loser-title" onClick={(event) => event.stopPropagation()}>
        <p className="eyebrow">{text.room.roundLoserModalEyebrow(round.roundNumber)}</p>
        <div className={`modal-loser-badge ${round.winnerReason === 'bombed' ? 'is-bombed' : ''}`} aria-hidden="true">
          {round.winnerReason === 'bombed' ? '💣' : '✕'}
        </div>
        <h2 id="round-loser-title">{isSelfLoser ? text.room.youLostHeadline : text.room.playerLostHeadline(loserName)}</h2>
        <p className="modal-reason">{reasonText}</p>
        {winnerNames.length > 0 && (
          <div className="round-result-note winner modal-winners">
            <CrownIcon /> <span>{text.room.winnerRound(winnerNames.join(', '))}</span>
          </div>
        )}
        {finalPlay && finalPlay.cards.length > 0 && (
          <div className="round-final-play-box">
            <div className="round-final-play-meta">
              <span className="eyebrow">{text.room.finalPlaySummaryTitle}</span>
              <strong>{text.room.finalPlayBy(finalPlayAuthor)}</strong>
            </div>
            <div className="round-final-play-cards">
              {finalPlay.cards.map((card) => <CardView card={card} key={card.id} small />)}
            </div>
          </div>
        )}
        <RoundHandsReveal room={room} currentPlayerId={currentPlayerId} compact />
        {!canStartNext && shufflerName && (
          <p className="muted modal-shuffler-note">{text.room.waitingLoserShuffle(shufflerName)}</p>
        )}
        <div className="modal-actions">
          <button className="primary-button" onClick={onClose}>{text.room.toLeaderboardButton}</button>
          {canStartNext && <button className="ghost-button" onClick={onStartNext}>{text.room.nextRoundButton}</button>}
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : modal
}

function RoundHandsReveal({ room, currentPlayerId, compact = false }: { room: PublicRoomState; currentPlayerId: string; compact?: boolean }) {
  const round = room.round
  const dealtHands = round?.dealtHands
  if (!round || !dealtHands || Object.keys(dealtHands).length === 0) return null

  const remainingHands = round.remainingHands ?? {}
  const winnerOrder = [...(round.autoWinnerIds ?? []), ...(round.finishedOrder ?? [])]
  const orderedPlayers = [...room.players]
    .filter((p) => (dealtHands[p.playerId]?.length ?? 0) > 0)
    .sort((a, b) => {
      const aWinIdx = winnerOrder.indexOf(a.playerId)
      const bWinIdx = winnerOrder.indexOf(b.playerId)
      if (aWinIdx >= 0 && bWinIdx >= 0) return aWinIdx - bWinIdx
      if (aWinIdx >= 0) return -1
      if (bWinIdx >= 0) return 1
      if (a.playerId === round.loserPlayerId) return 1
      if (b.playerId === round.loserPlayerId) return -1
      return a.seatCode.localeCompare(b.seatCode)
    })

  if (orderedPlayers.length === 0) return null

  return (
    <section className={`round-hands-reveal ${compact ? 'compact' : ''}`}>
      <div className="round-hands-header">
        <span className="eyebrow">{text.room.dealtCardsTitle}</span>
        <span className="round-hands-hint">{text.room.dealtCardsHint}</span>
      </div>
      <div className="round-hands-list">
        {orderedPlayers.map((player) => {
          const dealt = sortHand(dealtHands[player.playerId] ?? [])
          const remainingPlayableIds = new Set(
            (remainingHands[player.playerId] ?? [])
              .filter((card) => card.playable !== false)
              .map((card) => card.id)
          )
          const winRank = winnerOrder.indexOf(player.playerId) + 1
          const isLoser = round.loserPlayerId === player.playerId
          const isBombedLoser = isLoser && round.winnerReason === 'bombed'
          const isSelf = player.playerId === currentPlayerId
          return (
            <article className={`round-hand-row ${isLoser ? 'is-loser' : winRank === 1 ? 'is-first' : ''}`} key={player.playerId}>
              <div className="round-hand-meta">
                <div className="round-hand-player">
                  <span className="round-hand-seat">{player.seatCode}</span>
                  <strong>{player.displayName}{isSelf ? ` (${text.room.youBadge})` : ''}</strong>
                  {winRank > 0 && (
                    <span className="seat-winner-badge">
                      <CrownIcon /> #{winRank}
                    </span>
                  )}
                  {isLoser && (
                    <span className={`round-loser-pill ${isBombedLoser ? 'bombed' : ''}`}>
                      {isBombedLoser ? `💣 ${text.room.bombedStatusBadge}` : `✕ ${text.room.loserStatusBadge}`}
                    </span>
                  )}
                </div>
                <div className="round-hand-counts">
                  <span className="round-count-pill">{text.room.dealtCardsCountBadge(dealt.length)}</span>
                  {remainingPlayableIds.size > 0 ? (
                    <span className="round-count-pill remaining">{text.room.remainingCardsCountBadge(remainingPlayableIds.size)}</span>
                  ) : (
                    <span className="round-count-pill cleared">{text.room.cardsClearedBadge}</span>
                  )}
                </div>
              </div>
              <div className="round-dealt-cards">
                {dealt.map((card) => {
                  const isRemaining = remainingPlayableIds.has(card.id)
                  return (
                    <span className={`dealt-mini-card ${isRemaining ? 'is-remaining' : 'is-played'}`} key={card.id}>
                      <CardView card={card} small />
                    </span>
                  )
                })}
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

function BombExplosionOverlay({ blast }: { blast: BombBlastState }) {
  const shrapnelAngles = [0, 28, 58, 88, 118, 148, 180, 210, 240, 272, 304, 334]
  const overlay = (
    <div className={`bomb-explosion-overlay ${blast.isVictim ? 'is-victim' : ''}`} role="status" aria-live="assertive">
      <div className="bomb-explosion-flash" aria-hidden="true" />
      {blast.isVictim && (
        <svg className="bomb-screen-cracks" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          <g stroke="rgba(255, 224, 204, 0.55)" strokeWidth="2.2" fill="none" strokeLinecap="round">
            <path d="M0 0 L190 165 L310 150 L430 275 M190 165 L155 310 L240 420" />
            <path d="M1000 0 L815 180 L690 165 L595 270 M815 180 L860 340 L780 445" />
            <path d="M0 1000 L215 810 L355 835 L445 730 M215 810 L170 660" />
            <path d="M1000 1000 L790 815 L655 840 L570 725 M790 815 L845 660" />
          </g>
        </svg>
      )}
      <div className="bomb-explosion-stage" aria-hidden="true">
        <svg className="bomb-explosion-svg" viewBox="0 0 640 520">
          <defs>
            <radialGradient id="bombIronGrad" cx="36%" cy="32%" r="68%">
              <stop offset="0%" stopColor="#63707a" />
              <stop offset="38%" stopColor="#2b333a" />
              <stop offset="82%" stopColor="#12171b" />
              <stop offset="100%" stopColor="#090c0f" />
            </radialGradient>
            <radialGradient id="bombFireCore" cx="50%" cy="50%" r="55%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="28%" stopColor="#fff0a6" />
              <stop offset="62%" stopColor="#ff9429" />
              <stop offset="100%" stopColor="#e02f19" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="bombBlastOuter" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#ff6b2b" />
              <stop offset="55%" stopColor="#e62e1b" />
              <stop offset="100%" stopColor="#99140e" />
            </linearGradient>
            <linearGradient id="bombBlastInner" x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="#fff8cf" />
              <stop offset="50%" stopColor="#ffc83d" />
              <stop offset="100%" stopColor="#ff6a1a" />
            </linearGradient>
          </defs>

          {/* Phase 1: Falling Tactical/Arcade Cast-Iron Bomb with Sputtering Fuse */}
          <g className="bomb-svg-drop">
            <ellipse cx="320" cy="340" rx="54" ry="13" fill="rgba(0,0,0,0.38)" className="bomb-drop-shadow" />
            <g className="bomb-body-group">
              <path d="M336 178 C354 142, 394 146, 408 112" fill="none" stroke="#c89d66" strokeWidth="7" strokeLinecap="round" />
              <path d="M336 178 C354 142, 394 146, 408 112" fill="none" stroke="#7a5730" strokeWidth="7" strokeDasharray="5 6" strokeLinecap="round" />
              <rect x="301" y="172" width="38" height="20" rx="5" fill="#3a444c" stroke="#7f8e99" strokeWidth="2" />
              <circle cx="310" cy="182" r="2.5" fill="#b7c6d1" />
              <circle cx="330" cy="182" r="2.5" fill="#b7c6d1" />
              <circle cx="320" cy="252" r="72" fill="url(#bombIronGrad)" stroke="#495661" strokeWidth="2.5" />
              <path d="M274 222 A52 52 0 0 1 312 195" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="8" strokeLinecap="round" />
              <circle cx="268" cy="236" r="4" fill="rgba(255,255,255,0.35)" />
              <text x="320" y="264" textAnchor="middle" fill="#ff7b54" fontFamily="'Cinzel', Georgia, serif" fontWeight="800" fontSize="28" letterSpacing="2">BOM</text>
              <g className="bomb-fuse-spark" transform="translate(408 112)">
                <polygon points="0,-22 5,-6 22,0 5,6 0,22 -5,6 -22,0 -5,-6" fill="#ffe27a" />
                <polygon points="-14,-14 0,-5 14,-14 5,0 14,14 0,5 -14,14 -5,0" fill="#ff6a1a" />
                <circle cx="0" cy="0" r="6" fill="#ffffff" />
              </g>
            </g>
          </g>

          {/* Phase 2: Full Detonation Shockwaves, Smoke, Starburst & Shrapnel */}
          <g className="bomb-svg-detonation" transform="translate(320 252)">
            <circle className="bomb-shockwave-outer" cx="0" cy="0" r="220" fill="none" stroke="#ffb36b" strokeWidth="7" />
            <circle className="bomb-shockwave-inner" cx="0" cy="0" r="165" fill="none" stroke="#fff1b8" strokeWidth="4" strokeDasharray="18 10" />

            <g className="bomb-smoke-puffs">
              <circle cx="-118" cy="-58" r="62" fill="#231c1c" opacity="0.82" />
              <circle cx="122" cy="-52" r="66" fill="#271e1d" opacity="0.82" />
              <circle cx="-132" cy="56" r="58" fill="#1e1818" opacity="0.84" />
              <circle cx="128" cy="60" r="60" fill="#241c1b" opacity="0.84" />
              <circle cx="0" cy="-116" r="68" fill="#2c201f" opacity="0.8" />
              <circle cx="4" cy="108" r="64" fill="#1d1616" opacity="0.85" />
            </g>

            <polygon
              className="bomb-starburst-outer"
              fill="url(#bombBlastOuter)"
              points="0,-215 44,-118 136,-168 96,-72 208,-68 122,-4 214,68 102,76 142,174 46,118 0,212 -48,116 -144,170 -100,74 -212,64 -120,-6 -206,-74 -96,-74 -134,-170 -42,-118"
            />
            <polygon
              className="bomb-starburst-inner"
              fill="url(#bombBlastInner)"
              points="0,-148 34,-82 106,-112 72,-42 148,-24 82,18 134,82 58,68 62,142 8,92 -48,144 -52,70 -132,84 -80,20 -146,-26 -72,-44 -104,-114 -34,-82"
            />
            <circle className="bomb-fireball-core" cx="0" cy="0" r="115" fill="url(#bombFireCore)" />

            <g className="bomb-shrapnel-group">
              {shrapnelAngles.map((deg, idx) => (
                <g key={deg} transform={`rotate(${deg})`}>
                  <line
                    className="bomb-shrapnel-streak"
                    x1="64"
                    y1="0"
                    x2={idx % 2 === 0 ? '248' : '206'}
                    y2="0"
                    stroke={idx % 2 === 0 ? '#ffe48f' : '#ff7733'}
                    strokeWidth={idx % 2 === 0 ? '4.5' : '3'}
                    strokeLinecap="round"
                  />
                  <polygon
                    className="bomb-shrapnel-ember"
                    points={idx % 2 === 0 ? '230,-6 254,0 230,6' : '192,-5 212,0 192,5'}
                    fill="#fff5c0"
                  />
                </g>
              ))}
            </g>
          </g>
        </svg>
      </div>

      <div className="bomb-blast-callout">
        <span className="bomb-blast-kicker">💣 {text.room.bombBadge}</span>
        <strong>{blast.isVictim ? text.room.bombBlastYouTitle : text.room.bombBlastOtherTitle(blast.victimName)}</strong>
        <span className="bomb-blast-sub">{text.room.bombBlastSub(blast.bomberName)}</span>
        {blast.cards.length > 0 && (
          <div className="bomb-blast-cards">
            {blast.cards.map((card) => (
              <span className="bomb-blast-card" key={card.id}>
                <CardView card={card} small />
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  )
  return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay
}

function ShuffleStageOverlay({
  room,
  currentPlayerId,
  isHost,
  soundMuted,
  pendingStop,
  onToggleSound,
  onStopShuffle
}: {
  room: PublicRoomState
  currentPlayerId: string
  isHost: boolean
  soundMuted: boolean
  pendingStop: boolean
  onToggleSound: () => void
  onStopShuffle: () => void
}) {
  const [shuffleCount, setShuffleCount] = useState(1)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)

  const shuffler = room.players.find((player) => player.playerId === room.shufflerPlayerId) ?? null
  const shufflerName = shuffler?.displayName ?? 'Pemain'
  const isShuffler = room.shufflerPlayerId === currentPlayerId
  const shufflerUnavailable = !shuffler || !shuffler.online || Boolean(shuffler.spectatorOnly)
  const canTakeOver = isHost && !isShuffler && shufflerUnavailable
  const isLoserShuffler = Boolean(room.lastLoserPlayerId && room.shufflerPlayerId === room.lastLoserPlayerId)
  const readyPlayers = room.players.filter((player) => player.online && !player.spectatorOnly)

  useEffect(() => {
    const startedAt = room.shuffleStartedAt ?? Date.now()
    const syncClock = () => {
      const secs = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
      setElapsedSeconds(secs)
    }
    syncClock()
    const clockTimer = window.setInterval(syncClock, 250)

    playShuffleRiffleSound()
    const riffleTimer = window.setInterval(() => {
      setShuffleCount((prev) => prev + 1)
      playShuffleRiffleSound()
    }, SHUFFLE_LEAD_MS)

    return () => {
      window.clearInterval(clockTimer)
      window.clearInterval(riffleTimer)
    }
  }, [room.roomId, room.shuffleStartedAt])

  const overlay = (
    <section className="shuffle-page-overlay" role="dialog" aria-modal="true" aria-labelledby="shuffle-page-title">
      <div className="shuffle-page-felt-glow" aria-hidden="true" />
      <div className="shuffle-page-watermark" aria-hidden="true">LSI POKER</div>

      <header className="shuffle-page-header">
        <div className="shuffle-page-room-pills">
          <span className="status-pill online">{room.displayName}</span>
          <span className="status-pill">{text.room.roomConfigSummary(room.settings.deckCount, room.settings.idleTimeoutSeconds)}</span>
          <span className="status-pill">{text.room.shuffleReadyPlayers(readyPlayers.length)}</span>
        </div>
        <button
          type="button"
          className="ghost-button shuffle-sound-toggle"
          onClick={onToggleSound}
          aria-pressed={!soundMuted}
          title={soundMuted ? text.room.soundOff : text.room.soundOn}
        >
          <SpeakerIcon muted={soundMuted} />
          <span>{soundMuted ? text.room.soundOff : text.room.soundOn}</span>
        </button>
      </header>

      <div className="shuffle-page-center">
        <div className="shuffle-shuffler-banner">
          <span className={`shuffle-role-pill ${isLoserShuffler ? 'loser' : 'host'}`}>
            {isLoserShuffler ? <LoserBadgeIcon /> : <CrownIcon />}
            <span>{isLoserShuffler ? text.room.shuffleRoleLoserBadge : text.room.shuffleRoleHostBadge}</span>
          </span>
          <h1 id="shuffle-page-title" className="shuffle-hero-title">
            {isShuffler ? text.room.shuffleHeroSelfTitle : text.room.shuffleHeroOtherTitle(shufflerName)}
          </h1>
          <p className="shuffle-hero-sub">
            {shufflerUnavailable
              ? text.room.shuffleOfflineHint(shufflerName)
              : isShuffler
                ? text.room.shuffleSelfHint
                : text.room.shuffleOtherHint(shufflerName)}
          </p>
        </div>

        <div className="shuffle-arena" aria-hidden="true">
          <span className="shuffle-arena-ring" />
          <span className="deck-felt-shadow is-looping" />
          <div className="shuffle-orbit-layer">
            {Array.from({ length: 6 }).map((_, orbitIdx) => (
              <span
                key={orbitIdx}
                className={`card-back shuffle-orbit-card orbit-${orbitIdx}`}
                style={{ '--orbit-idx': orbitIdx } as CSSProperties}
              />
            ))}
          </div>
          <div className="deck-stack shuffling-loop">
            {Array.from({ length: 14 }).map((_, idx) => {
              const isRight = idx % 2 === 1
              const pairIdx = Math.floor(idx / 2)
              const cardStyle = {
                '--layer': idx,
                '--pair-idx': pairIdx,
                '--riffle-shift': `${(6 - pairIdx) * 2.4}px`,
                zIndex: idx + 1
              } as CSSProperties
              return (
                <span
                  key={idx}
                  className={`card-back ${isRight ? 'packet-right' : 'packet-left'}`}
                  style={cardStyle}
                />
              )
            })}
          </div>
        </div>

        <div className="shuffle-telemetry-pill">
          <span className="shuffle-live-dot" aria-hidden="true" />
          <span>{text.room.shuffleCountLabel(shuffleCount, elapsedSeconds)}</span>
        </div>
      </div>

      <footer className="shuffle-page-actions">
        {(isShuffler || canTakeOver) ? (
          <button
            type="button"
            className="primary-button shuffle-stop-btn"
            disabled={pendingStop}
            onClick={onStopShuffle}
          >
            {pendingStop
              ? text.room.stoppingShuffleButton
              : canTakeOver
                ? text.room.takeOverShuffleButton
                : text.room.stopShuffleButton}
          </button>
        ) : (
          <div className="shuffle-waiting-footer">
            <span className="shuffle-waiting-note">{text.room.shuffleOtherHint(shufflerName)}</span>
          </div>
        )}
        <div className="shuffle-waiting-roster" aria-label={text.room.players}>
          {readyPlayers.map((player) => (
            <span
              key={player.playerId}
              className={`shuffle-roster-chip ${player.playerId === room.shufflerPlayerId ? 'shuffler' : ''}`}
            >
              <span className="shuffle-roster-seat">{player.seatCode}</span>
              <span>{player.displayName}</span>
            </span>
          ))}
        </div>
      </footer>
    </section>
  )

  return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay
}

function WarisanResolvedOverlay({ result, isSelfWinner }: { result: InheritanceResult; isSelfWinner: boolean }) {
  const losingContenders = result.contenders.filter((c) => !c.isWinner)
  const headline = result.wonBySubmission
    ? (isSelfWinner ? text.room.warisanYouWonTitle : text.room.warisanPlayerWonTitle(result.winnerDisplayName))
    : (isSelfWinner ? text.room.warisanYouFallbackTitle : text.room.warisanPlayerFallbackTitle(result.winnerDisplayName))
  const subtitle = result.wonBySubmission
    ? (losingContenders.length > 0
        ? text.room.warisanBeatOthersSub(result.fromDisplayName, losingContenders.map((c) => c.displayName).join(', '))
        : text.room.warisanSingleWinSub(result.fromDisplayName))
    : text.room.warisanNoBidSub(result.fromDisplayName)

  return (
    <div className={`warisan-resolved-overlay ${result.wonBySubmission ? 'is-clash-win' : 'is-fallback'}`} role="status" aria-live="polite">
      <svg className="warisan-sunburst-svg" viewBox="0 0 600 600" aria-hidden="true">
        <defs>
          <radialGradient id="warisanHaloGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#ffe79e" stopOpacity="0.48" />
            <stop offset="52%" stopColor="#dfb66e" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#dfb66e" stopOpacity="0" />
          </radialGradient>
        </defs>
        <circle cx="300" cy="300" r="250" fill="url(#warisanHaloGrad)" />
        <g className="warisan-rays-spin" transform="translate(300 300)">
          {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => (
            <polygon
              key={deg}
              points="-16,-20 16,-20 34,-265 -34,-265"
              fill="rgba(246, 213, 143, 0.12)"
              transform={`rotate(${deg})`}
            />
          ))}
        </g>
      </svg>

      <div className="warisan-resolved-card">
        <div className="warisan-crest-badge" aria-hidden="true">
          <svg viewBox="0 0 64 48" className="warisan-crown-svg">
            <path
              d="M8 38 L4 14 L20 24 L32 7 L44 24 L60 14 L56 38 Z"
              fill="#f6d58f"
              stroke="#fff3cf"
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <rect x="8" y="40" width="48" height="5" rx="2.5" fill="#dfb66e" />
            <circle cx="32" cy="7" r="3.5" fill="#ffffff" />
            <circle cx="4" cy="14" r="2.8" fill="#ffe29e" />
            <circle cx="60" cy="14" r="2.8" fill="#ffe29e" />
          </svg>
          <span>{result.wonBySubmission ? text.room.warisanWonKicker : text.room.warisanPassedKicker}</span>
        </div>

        <strong>{headline}</strong>
        <span className="warisan-resolved-sub">{subtitle}</span>

        {(result.inheritedCards.length > 0 || result.winningCards.length > 0) && (
          <div className="warisan-duel-stage" aria-hidden="true">
            {result.inheritedCards.length > 0 && (
              <div className="warisan-duel-side origin">
                <span className="warisan-duel-caption">{text.room.warisanOriginLabel(result.fromDisplayName)}</span>
                <div className="warisan-duel-cards">
                  {result.inheritedCards.map((card) => (
                    <span className="warisan-mini-card faded" key={card.id}>
                      <CardView card={card} small />
                    </span>
                  ))}
                </div>
              </div>
            )}

            {result.wonBySubmission && result.winningCards.length > 0 && (
              <>
                <div className="warisan-duel-arrow">
                  <span>⚔</span>
                </div>
                <div className="warisan-duel-side winner">
                  <span className="warisan-duel-caption winner">
                    <CrownIcon /> {text.room.warisanHighestLabel(result.winnerDisplayName)}
                  </span>
                  <div className="warisan-duel-cards">
                    {result.winningCards.map((card) => (
                      <span className="warisan-mini-card winning" key={card.id}>
                        <CardView card={card} small />
                      </span>
                    ))}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {losingContenders.length > 0 && (
          <div className="warisan-outbid-list">
            {losingContenders.map((loser) => (
              <span className="warisan-outbid-chip" key={loser.playerId}>
                <span className="warisan-back-icon" aria-hidden="true" />
                {text.room.warisanOutbidChip(loser.displayName)}
              </span>
            ))}
          </div>
        )}

        {isSelfWinner && !result.wonBySubmission && (
          <span className="your-turn-screen-mode warisan-self-turn">
            {text.room.turnYou} · {text.room.leadMode}
          </span>
        )}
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
  seatChatBubbles,
  onToggleMuteSoundboard,
  onKickPlayer,
  onTransferHost
}: {
  room: PublicRoomState
  canKick?: boolean
  currentPlayerId?: string
  mutedSoundboardIds?: string[]
  seatChatBubbles?: Record<string, RoomChatMessage>
  onToggleMuteSoundboard?: (playerId: string) => void
  onKickPlayer?: (playerId: string) => void
  onTransferHost?: (playerId: string) => void
}) {
  const [confirmKickId, setConfirmKickId] = useState<string | null>(null)
  const [contextMenu, setContextMenu] = useState<{ playerId: string; x: number; y: number } | null>(null)
  const longPressTimerRef = useRef<number | null>(null)
  const inRound = room.status === 'inRound'
  const activePlayerId = inRound ? room.round?.activePlayerId : null
  const winners = [...(room.round?.autoWinnerIds ?? []), ...(room.round?.finishedOrder ?? [])]
  const menuPlayer = contextMenu ? room.players.find((player) => player.playerId === contextMenu.playerId) ?? null : null

  const clearLongPress = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }

  const openContextMenu = (playerId: string, clientX: number, clientY: number) => {
    const menuWidth = 228
    const menuHeight = 108
    const pad = 10
    const maxX = Math.max(pad, window.innerWidth - menuWidth - pad)
    const maxY = Math.max(pad, window.innerHeight - menuHeight - pad)
    setContextMenu({
      playerId,
      x: Math.min(Math.max(pad, clientX), maxX),
      y: Math.min(Math.max(pad, clientY), maxY)
    })
  }

  useEffect(() => () => clearLongPress(), [])

  useEffect(() => {
    if (!confirmKickId) return
    const timer = window.setTimeout(() => setConfirmKickId(null), 3500)
    return () => window.clearTimeout(timer)
  }, [confirmKickId])

  useEffect(() => {
    if (!contextMenu) return
    if (!canKick || !onTransferHost || !menuPlayer) {
      setContextMenu(null)
      return
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null)
    }
    const handleDismiss = () => setContextMenu(null)
    window.addEventListener('keydown', handleKey)
    window.addEventListener('scroll', handleDismiss, true)
    window.addEventListener('resize', handleDismiss)
    return () => {
      window.removeEventListener('keydown', handleKey)
      window.removeEventListener('scroll', handleDismiss, true)
      window.removeEventListener('resize', handleDismiss)
    }
  }, [contextMenu, canKick, onTransferHost, menuPlayer])

  const contextMenuOverlay = contextMenu && canKick && onTransferHost && menuPlayer ? (
    <>
      <div
        className="seat-context-backdrop"
        onClick={() => setContextMenu(null)}
        onContextMenu={(event) => {
          event.preventDefault()
          setContextMenu(null)
        }}
        aria-hidden="true"
      />
      <div
        className="seat-context-menu"
        style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
        role="menu"
        aria-label={menuPlayer.displayName}
      >
        <div className="seat-context-header">
          <span className="round-hand-seat">{menuPlayer.seatCode}</span>
          <strong>{menuPlayer.displayName}</strong>
        </div>
        <button
          type="button"
          className="seat-context-item"
          role="menuitem"
          disabled={!menuPlayer.online}
          onClick={() => {
            if (!menuPlayer.online) return
            onTransferHost(menuPlayer.playerId)
            setContextMenu(null)
          }}
        >
          <CrownIcon />
          <span>
            {text.room.transferHostMenuAction}
            {!menuPlayer.online && <small className="seat-context-sub">{text.room.transferHostOfflineTitle}</small>}
          </span>
        </button>
      </div>
    </>
  ) : null

  return (
    <>
      <div className="seat-grid">
      {room.players.map((player) => {
        const isTvSeat = Boolean(player.spectatorOnly)
        const isCurrentTurn = !isTvSeat && activePlayerId === player.playerId
        const isWinner = !isTvSeat && inRound && (player.roundStatus === 'finished' || player.roundStatus === 'autoWinner')
        const place = isWinner ? winners.indexOf(player.playerId) + 1 : 0
        const canKickTarget = Boolean(canKick && onKickPlayer && player.playerId !== currentPlayerId)
        const canTransferTarget = Boolean(canKick && onTransferHost && player.playerId !== currentPlayerId)
        const isSelf = player.playerId === currentPlayerId
        const isSoundMutedByMe = mutedSoundboardIds.includes(player.playerId)
        const isAfk = !isTvSeat && inRound && Boolean(player.afk) && !isWinner && player.roundStatus === 'active'
        const isLastLoser = Boolean(!isTvSeat && room.lastLoserPlayerId && room.lastLoserPlayerId === player.playerId)
        const isTopLeader = Boolean(!isTvSeat && !isLastLoser && room.topLeaderPlayerId && room.topLeaderPlayerId === player.playerId)
        const activeChatBubble = seatChatBubbles?.[player.playerId]
        const isConfirmingKick = confirmKickId === player.playerId
        const statusLabel = isTvSeat
          ? (player.isHost ? text.room.tvHostStatus : text.room.tvSeatBadge)
          : isAfk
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
          <div className="seat-card-wrap" key={player.playerId}>
            <article
              className={`seat-card ${player.isHost ? 'host' : ''} ${canTransferTarget ? 'host-manageable' : ''} ${isTvSeat ? 'tv-spectator' : ''} ${isCurrentTurn ? 'active-turn' : ''} ${isWinner ? 'winner' : ''} ${isAfk ? 'afk' : ''} ${isTopLeader ? 'top-leader' : ''} ${isLastLoser ? 'last-loser' : ''}`}
              title={canTransferTarget ? text.room.transferHostContextHint : undefined}
              onContextMenu={canTransferTarget ? (event) => {
                event.preventDefault()
                clearLongPress()
                setConfirmKickId(null)
                openContextMenu(player.playerId, event.clientX, event.clientY)
              } : undefined}
              onTouchStart={canTransferTarget ? (event) => {
                if (event.touches.length !== 1) return
                const targetEl = event.target as HTMLElement | null
                if (targetEl?.closest('button')) return
                const { clientX, clientY } = event.touches[0]
                clearLongPress()
                longPressTimerRef.current = window.setTimeout(() => {
                  longPressTimerRef.current = null
                  setConfirmKickId(null)
                  openContextMenu(player.playerId, clientX, clientY)
                }, 480)
              } : undefined}
              onTouchEnd={canTransferTarget ? clearLongPress : undefined}
              onTouchMove={canTransferTarget ? clearLongPress : undefined}
              onTouchCancel={canTransferTarget ? clearLongPress : undefined}
            >
              <div className="seat-number">{player.seatCode}</div>
              <div className="seat-info">
                <strong
                  className={isTopLeader ? 'is-fire-leader' : isLastLoser ? 'is-round-loser' : undefined}
                  title={isTopLeader ? text.room.topLeaderTooltip : isLastLoser ? text.room.lastLoserTooltip : undefined}
                >
                  {isTopLeader && <FlameLeaderIcon />}
                  {isLastLoser && <LoserBadgeIcon />}
                  {isWinner && !isTopLeader && <CrownIcon />}
                  <span className="seat-name-fire-box">
                    {isTopLeader && <NameFireAura />}
                    <MarqueeName text={player.displayName} />
                  </span>
                </strong>
                <p className="seat-status-line">
                  {isLastLoser && <span className="seat-loser-badge">{text.room.playerListLoserBadge}</span>}
                  {isAfk && <span className="seat-afk-badge">{text.room.afkBadge}</span>}
                  <span>{statusLabel}</span>
                </p>
              </div>
              <div className="seat-meta">
                <span className="seat-meta-main">
                  {isTvSeat ? (
                    <span className="seat-tv-badge">{text.room.tvSeatBadge}</span>
                  ) : (
                    inRound && (
                      isWinner
                        ? <span className="seat-winner-badge"><CrownIcon /> {place > 0 ? `#${place}` : text.room.finished}</span>
                        : <span className="seat-cards">{text.room.cardCount(player.cardCount)}</span>
                    )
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
            {activeChatBubble && (
              <div
                className={`seat-chat-bubble ${activeChatBubble.spectatorOnly ? 'spectator' : ''}`}
                key={activeChatBubble.id}
                aria-hidden="true"
              >
                {activeChatBubble.spectatorOnly && <span className="seat-chat-spec-tag">{text.room.chatSpectatorBadge}</span>}
                <span className="seat-chat-bubble-text">{activeChatBubble.text}</span>
              </div>
            )}
          </div>
        )
      })}
      </div>
      {contextMenuOverlay && (typeof document !== 'undefined' ? createPortal(contextMenuOverlay, document.body) : contextMenuOverlay)}
    </>
  )
}

function GameTable({ room, privateState, isHost, selectedCards, setSelectedCards, canPlay, canQueueSkip, queuedSkip, isTurn, isDealing, dealStage, dealLeadMs, inBombWindow, inInheritance, canSetorInheritance, hasPassedInheritance, canBombNow, turnSeconds, inheritanceSeconds, bombWindowSeconds, floatingReactions, pokerFireBurst, warisanNotice, finalCardReveal, onSkipFinalReveal, soundboardClips, clipVolumes, mutedSoundboardIds, seatChatBubbles, isPaused, onToggleMuteSoundboard, onPauseResume, onSendEmote, onPlaySoundboard, onChangeClipVolume, onDeleteSoundboard, onOpenSoundboardUpload, onKickPlayer, onTransferHost, onToggleQueueSkip, onClearQueuedSkip, onPlay, onPass }: { room: PublicRoomState; privateState: PrivateRoomState; isHost: boolean; selectedCards: string[]; setSelectedCards: (value: string[]) => void; canPlay: boolean; canQueueSkip: boolean; queuedSkip: boolean; isTurn: boolean; isDealing: boolean; dealStage: 'shuffling' | 'dealing'; dealLeadMs: number; inBombWindow: boolean; inInheritance: boolean; canSetorInheritance: boolean; hasPassedInheritance: boolean; canBombNow: boolean; turnSeconds: number | null; inheritanceSeconds: number | null; bombWindowSeconds: number | null; floatingReactions: FloatingReaction[]; pokerFireBurst: { key: string; cards: Card[]; playerId: string; playedAt: number } | null; warisanNotice: InheritanceResult | null; finalCardReveal: FinalCardRevealState | null; onSkipFinalReveal: () => void; soundboardClips: SoundboardClip[]; clipVolumes: Record<string, number>; mutedSoundboardIds: string[]; seatChatBubbles?: Record<string, RoomChatMessage>; isPaused: boolean; onToggleMuteSoundboard: (playerId: string) => void; onPauseResume: () => void; onSendEmote: (emote: string) => void; onPlaySoundboard: (clipId: string, clipName: string) => void; onChangeClipVolume: (clipId: string, volumePercent: number) => void; onDeleteSoundboard: (clipId: string) => void; onOpenSoundboardUpload: () => void; onKickPlayer: (playerId: string) => void; onTransferHost: (playerId: string) => void; onToggleQueueSkip: () => void; onClearQueuedSkip: () => void; onPlay: () => void; onPass: () => void }) {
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
  const [spectatorFocusId, setSpectatorFocusId] = useState<string>('all')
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
    setSpectatorFocusId('all')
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
  const isTvSpectator = Boolean(selfPlayer?.spectatorOnly)
  const isPlayerTurn = Boolean(!isTvSpectator && isTurn && selfPlayer?.roundStatus === 'active' && !inBombWindow && !inInheritance)
  const isSpectatingWinner = Boolean(
    !isTvSpectator
    && (selfPlayer?.roundStatus === 'finished' || selfPlayer?.roundStatus === 'autoWinner' || selfPlayer?.roundStatus === 'waiting')
    && privateState.spectatorHands
  )
  const spectatorTargets = useMemo(() => {
    if (!isSpectatingWinner || !privateState.spectatorHands) return []
    return room.players
      .filter((p) => p.playerId !== privateState.playerId && p.roundStatus === 'active' && privateState.spectatorHands?.[p.playerId])
      .map((p) => {
        const cards = sortHand(privateState.spectatorHands?.[p.playerId] ?? [])
        const isOpponentTurn = room.round?.activePlayerId === p.playerId && !inBombWindow && !inInheritance
        const opponentBeatable = isOpponentTurn && room.round?.turnMode === 'respond' && play && play.playerId !== p.playerId
          ? getBeatingCardIds(cards, play.combination)
          : null
        return {
          player: p,
          cards,
          isOpponentTurn,
          beatableIds: opponentBeatable
        }
      })
  }, [isSpectatingWinner, privateState.spectatorHands, privateState.playerId, room.players, room.round?.activePlayerId, room.round?.turnMode, inBombWindow, inInheritance, play])
  const activeSpectatorFocus = spectatorFocusId !== 'all' && spectatorTargets.some((item) => item.player.playerId === spectatorFocusId)
    ? spectatorFocusId
    : 'all'
  const visibleSpectatorTargets = activeSpectatorFocus === 'all'
    ? spectatorTargets
    : spectatorTargets.filter((item) => item.player.playerId === activeSpectatorFocus)
  const effectiveHandMode = isSpectatingWinner && handMode === 'auto' ? 'pinned' : handMode
  const hasRightColumn = showHistoryPanel || showReactionsPanel
  const layoutClass = `game-layout ${!showPlayersPanel ? 'no-left' : ''} ${!hasRightColumn ? 'no-right' : ''}`
  const isCompactTable = tableAreaWidth > 0 && tableAreaWidth <= 520
  const cardWidth = isCompactTable ? 58 : 78
  const preferredOverlap = isCompactTable
    ? (hand.length <= 6 ? -8 : hand.length <= 10 ? -16 : -22)
    : (hand.length <= 8 ? -10 : hand.length <= 15 ? -20 : hand.length <= 22 ? -30 : -35)
  const horizontalTrackWidth = tableAreaWidth > 0 ? Math.max(220, tableAreaWidth - (isCompactTable ? 28 : 68)) : 640
  const minVisibleStep = isCompactTable ? 25 : 22
  const maxPerRow = Math.max(5, 1 + Math.floor((horizontalTrackWidth - cardWidth) / minVisibleStep))
  const singleRowLimit = isCompactTable ? Math.min(11, maxPerRow) : Math.min(28, maxPerRow)
  const isMultiRow = hand.length > singleRowLimit
  const rowCount = isMultiRow ? Math.max(2, Math.ceil(hand.length / singleRowLimit)) : 1
  const handRows: Array<{ cards: typeof hand; startIndex: number }> = []
  if (isMultiRow) {
    const baseCount = Math.floor(hand.length / rowCount)
    const remainder = hand.length % rowCount
    let offset = 0
    for (let r = 0; r < rowCount; r += 1) {
      const size = baseCount + (r < remainder ? 1 : 0)
      handRows.push({ cards: hand.slice(offset, offset + size), startIndex: offset })
      offset += size
    }
  } else {
    handRows.push({ cards: hand, startIndex: 0 })
  }
  const widestRowLength = handRows.reduce((max, row) => Math.max(max, row.cards.length), 0)
  const maxStepToFit = widestRowLength > 1
    ? Math.floor((horizontalTrackWidth - cardWidth) / (widestRowLength - 1))
    : cardWidth
  const effectiveStep = isMultiRow
    ? Math.max(minVisibleStep, Math.min(cardWidth - (isCompactTable ? 22 : 34), maxStepToFit))
    : Math.max(minVisibleStep, Math.min(cardWidth + preferredOverlap, maxStepToFit))
  const fanOverlap = `-${Math.max(0, cardWidth - effectiveStep)}px`
  const maxFanAngle = isMultiRow ? 0 : Math.min(6.5, Math.max(2.0, hand.length * 0.24))
  const roundWinners = [...(room.round?.autoWinnerIds ?? []), ...(room.round?.finishedOrder ?? [])]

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
          <SeatGrid room={room} canKick={isHost} currentPlayerId={privateState.playerId} mutedSoundboardIds={mutedSoundboardIds} seatChatBubbles={seatChatBubbles} onToggleMuteSoundboard={onToggleMuteSoundboard} onKickPlayer={onKickPlayer} onTransferHost={onTransferHost} />
          <div className="rule-note">{text.room.ruleNote}</div>
        </aside>
      )}
      <section className={`table-area ${isTvSpectator ? 'tv-spectator-mode' : `hand-mode-${effectiveHandMode}`}`} ref={tableAreaRef}>
        <div className="mobile-players-strip" aria-label={text.room.players}>
          {room.players.map((player) => {
            const isTvSeat = Boolean(player.spectatorOnly)
            const isCurrentTurn = !isTvSeat && room.round?.activePlayerId === player.playerId
            const isWinner = !isTvSeat && (player.roundStatus === 'finished' || player.roundStatus === 'autoWinner')
            const place = isWinner ? roundWinners.indexOf(player.playerId) + 1 : 0
            const isAfk = !isTvSeat && Boolean(player.afk) && !isWinner && player.roundStatus === 'active'
            const isLastLoser = Boolean(!isTvSeat && room.lastLoserPlayerId && room.lastLoserPlayerId === player.playerId)
            const isTopLeader = Boolean(!isTvSeat && !isLastLoser && room.topLeaderPlayerId && room.topLeaderPlayerId === player.playerId)
            const hasChat = Boolean(seatChatBubbles?.[player.playerId])
            const statusClasses = [
              'mobile-player-pill',
              isCurrentTurn ? 'active-turn' : '',
              isWinner ? 'winner' : '',
              isTvSeat ? 'tv-spectator' : '',
              isTopLeader ? 'top-leader' : '',
              isLastLoser ? 'last-loser' : '',
              isAfk ? 'afk' : '',
              !player.online ? 'offline' : '',
              hasChat ? 'has-chat' : ''
            ].filter(Boolean).join(' ')
            return (
              <div className={statusClasses} key={player.playerId}>
                <span className="mobile-player-seat">{player.seatCode}</span>
                {isTopLeader && <FlameLeaderIcon />}
                {isLastLoser && <LoserBadgeIcon />}
                {isWinner && !isTopLeader && <CrownIcon />}
                <span className="mobile-player-name">{player.displayName}</span>
                {isTvSeat ? (
                  <span className="mobile-player-count tv">TV</span>
                ) : isWinner ? (
                  <span className="mobile-player-count winner">{place > 0 ? `#${place}` : '✓'}</span>
                ) : (
                  <span className="mobile-player-count">{player.cardCount}</span>
                )}
                <span className={!player.online ? 'dot' : isAfk ? 'dot afk' : 'dot online'} />
              </div>
            )
          })}
        </div>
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
              <div className={`dealing-deck ${dealStage === 'dealing' ? 'is-dispensing' : 'is-shuffling'}`} aria-live="polite">
                <div className="deck-stage-3d" aria-hidden="true">
                  <span className="deck-felt-shadow" />
                  <div className={`deck-stack ${dealStage === 'dealing' ? 'dispensing' : 'shuffling'}`}>
                    {Array.from({ length: 12 }).map((_, idx) => {
                      const isRight = idx % 2 === 1
                      const pairIdx = Math.floor(idx / 2)
                      const cardStyle = {
                        '--layer': idx,
                        '--pair-idx': pairIdx,
                        '--riffle-shift': `${(5 - pairIdx) * 2.5}px`,
                        zIndex: idx + 1
                      } as CSSProperties
                      return (
                        <span
                          key={idx}
                          className={`card-back ${isRight ? 'packet-right' : 'packet-left'}`}
                          style={cardStyle}
                        />
                      )
                    })}
                    {dealStage === 'dealing' && (
                      <>
                        <span className="card-back deck-flyer flyer-self" />
                        <span className="card-back deck-flyer flyer-left" />
                        <span className="card-back deck-flyer flyer-right" />
                        <span className="card-back deck-flyer flyer-top" />
                      </>
                    )}
                  </div>
                </div>
                <span className="shuffle-badge">
                  {dealStage === 'dealing' ? text.room.dealingCards : text.room.shufflingCards}
                </span>
              </div>
            ) : (() => {
              const activePlay = finalCardReveal?.play ?? play ?? null
              const warisanBoardCards = !activePlay && !pokerFireBurst && warisanNotice?.wonBySubmission && warisanNotice.winningCards.length > 0
                ? warisanNotice.winningCards
                : null
              const boardCards = activePlay?.cards ?? pokerFireBurst?.cards ?? warisanBoardCards ?? null
              if (!boardCards) return null
              const isBurstOnly = !activePlay && Boolean(pokerFireBurst)
              const isWarisanBurst = !activePlay && !pokerFireBurst && Boolean(warisanBoardCards)
              const isFinalReveal = Boolean(finalCardReveal)
              const boardPlayerId = activePlay?.playerId ?? pokerFireBurst?.playerId ?? warisanNotice?.winnerPlayerId ?? ''
              const boardPlayedAt = activePlay?.playedAt ?? pokerFireBurst?.playedAt ?? warisanNotice?.resolvedAt ?? 0
              const isPokerPlay = Boolean((activePlay && !activePlay.combination.isBomb && activePlay.combination.highRank === '2') || isBurstOnly)
              const isBombPlay = Boolean(activePlay?.combination.isBomb)
              const isSelfPlay = boardPlayerId === privateState.playerId
              const throwerIndex = room.players.findIndex((p) => p.playerId === boardPlayerId)
              const relX = room.players.length > 1 && throwerIndex >= 0
                ? (throwerIndex + 0.5) / room.players.length - 0.5
                : 0
              const fromX = isSelfPlay ? 0 : Math.round(relX * 220)
              const fromY = isSelfPlay ? 140 : -92
              const fromScale = isSelfPlay ? 1.24 : 0.8
              return (
                <div className="board-cards-stack">
                  <div
                    className={`played-cards ${isBombPlay ? 'bomb' : ''} ${isPokerPlay ? 'is-poker' : ''} ${isBurstOnly ? 'poker-burst' : ''} ${isWarisanBurst ? 'is-warisan-win' : ''} ${isFinalReveal ? `is-final-reveal ${finalCardReveal?.isLastTwoLoss ? 'is-last-two' : ''}` : ''}`}
                    key={`${room.round?.roundNumber ?? 0}-${boardPlayerId}-${boardCards.map((c) => c.id).join(',')}`}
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
                  {isFinalReveal && finalCardReveal && (
                    <button
                      type="button"
                      className={`final-card-banner ${finalCardReveal.isLastTwoLoss ? 'is-last-two' : ''}`}
                      onClick={onSkipFinalReveal}
                    >
                      <span>{finalCardReveal.isLastTwoLoss ? '⚠' : '★'}</span>
                      <span>
                        {finalCardReveal.isLastTwoLoss
                          ? text.room.finalLastTwoRevealBadge(finalCardReveal.playerName)
                          : text.room.finalCardRevealBadge(finalCardReveal.playerName)}
                      </span>
                    </button>
                  )}
                  {isWarisanBurst && warisanNotice && (
                    <span className="warisan-table-pill">
                      <CrownIcon /> {text.room.warisanTableNote(warisanNotice.winnerDisplayName)}
                    </span>
                  )}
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
            {!isTvSpectator && (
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
            )}
          </div>
          {isTvSpectator && (
            <div className="tv-mode-banner" role="status">
              <span className="tv-mode-dot" aria-hidden="true" />
              <span>{text.room.tvModeBanner}</span>
            </div>
          )}
        </div>
        {!isTvSpectator && (
        <div className={`hand-dock hand-panel mode-${effectiveHandMode} ${isSpectatingWinner ? 'is-spectator' : ''} ${isPlayerTurn ? 'your-turn' : ''} ${draggedCardId ? 'is-dragging' : ''}`}>
          <div className="hand-heading">
            <div>
              <p className="eyebrow hand-eyebrow">{isSpectatingWinner ? text.room.spectatorEyebrow : text.room.handEyebrow}</p>
              <div className="hand-title-row">
                {!isSpectatingWinner && <h3>{text.room.cardCount(privateState.hand.length)}</h3>}
                {isPlayerTurn && (
                  <span className="hand-turn-pill">
                    <span className="your-turn-dot" aria-hidden="true" />
                    {text.room.yourTurnCallout}
                  </span>
                )}
                {!isSpectatingWinner && effectiveHandMode !== 'hidden' && <span className="hand-hint">{text.room.dragReorderHint}</span>}
                {(() => {
                  const me = selfPlayer
                  if (me?.roundStatus === 'waiting') {
                    return <span className="round-count-pill">{text.room.waitingSpectatorBadge}</span>
                  }
                  if (me?.roundStatus !== 'finished' && me?.roundStatus !== 'autoWinner') return null
                  const winners = [...(room.round?.autoWinnerIds ?? []), ...(room.round?.finishedOrder ?? [])]
                  const place = winners.indexOf(privateState.playerId) + 1
                  return <span className="seat-winner-badge"><CrownIcon /> {text.room.youWonRound(place)}</span>
                })()}
                {isSpectatingWinner && effectiveHandMode !== 'hidden' && (
                  <span className="hand-hint">{text.room.spectatorHint}</span>
                )}
              </div>
            </div>
            <div className="action-buttons">
              {isSpectatingWinner && effectiveHandMode !== 'hidden' && spectatorTargets.length > 1 && (
                <div className="spectator-filter-tabs" role="tablist" aria-label={text.room.spectatorEyebrow}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeSpectatorFocus === 'all'}
                    className={`spectator-tab-btn ${activeSpectatorFocus === 'all' ? 'active' : ''}`}
                    onClick={() => setSpectatorFocusId('all')}
                  >
                    {text.room.spectatorAllTab(spectatorTargets.length)}
                  </button>
                  {spectatorTargets.map((item) => (
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeSpectatorFocus === item.player.playerId}
                      className={`spectator-tab-btn ${activeSpectatorFocus === item.player.playerId ? 'active' : ''} ${item.isOpponentTurn ? 'is-turn' : ''}`}
                      key={item.player.playerId}
                      onClick={() => setSpectatorFocusId(item.player.playerId)}
                    >
                      {item.isOpponentTurn && <span className="your-turn-dot" aria-hidden="true" />}
                      <span>{item.player.displayName} ({item.cards.length})</span>
                    </button>
                  ))}
                </div>
              )}
              {!isSpectatingWinner && effectiveHandMode !== 'hidden' && (
                <button
                  type="button"
                  className="ghost-button hand-pin-btn"
                  onClick={() => setHandMode((prev) => (prev === 'pinned' ? 'auto' : 'pinned'))}
                >
                  {handMode === 'pinned' ? text.room.unpinDeckButton : text.room.pinDeckButton}
                </button>
              )}
              <button
                type="button"
                className="ghost-button"
                aria-expanded={effectiveHandMode !== 'hidden'}
                onClick={() => setHandMode((prev) => (prev === 'hidden' ? 'auto' : 'hidden'))}
              >
                {effectiveHandMode === 'hidden' ? text.room.showDeckButton : text.room.hideDeckButton}
              </button>
              {!isSpectatingWinner && effectiveHandMode !== 'hidden' && customOrder.length > 0 && (
                <button type="button" className="ghost-button" onClick={() => setCustomOrder([])}>{text.room.resetOrderButton}</button>
              )}
              {!isSpectatingWinner && effectiveHandMode !== 'hidden' && selectedCards.length > 0 && (
                <button type="button" className="ghost-button" onClick={() => setSelectedCards([])}>{text.room.clearSelectionButton}</button>
              )}
            </div>
          </div>
          {effectiveHandMode !== 'hidden' && isSpectatingWinner && (
            visibleSpectatorTargets.length === 0 ? (
              <p className="muted spectator-empty-note">{text.room.spectatorEmpty}</p>
            ) : (
              <div className={`spectator-hands-grid ${visibleSpectatorTargets.length === 1 ? 'single-target' : ''}`}>
                {visibleSpectatorTargets.map((target) => (
                  <article
                    className={`spectator-player-card ${target.isOpponentTurn ? 'active-turn' : ''}`}
                    key={target.player.playerId}
                  >
                    <div className="spectator-player-head">
                      <div className="spectator-player-id">
                        <span className="round-hand-seat">{target.player.seatCode}</span>
                        <strong>{target.player.displayName}</strong>
                        {target.isOpponentTurn && (
                          <span className="spectator-turn-pill">
                            <span className="your-turn-dot" aria-hidden="true" />
                            {text.room.turnPlayer(target.player.displayName)}
                          </span>
                        )}
                        {target.player.afk && <span className="seat-afk-badge">{text.room.afkBadge}</span>}
                      </div>
                      <span className="round-count-pill">{text.room.cardCount(target.cards.length)}</span>
                    </div>
                    <div className="spectator-card-strip">
                      {target.cards.map((card) => {
                        const isLocked = card.playable === false
                        const isWeaker = !isLocked && target.beatableIds !== null && !target.beatableIds.has(card.id)
                        const isBeatable = !isLocked && target.beatableIds !== null && target.beatableIds.has(card.id)
                        return (
                          <span className="spectator-mini-card" key={card.id}>
                            <CardView card={card} small weaker={isWeaker} beatable={isBeatable} />
                          </span>
                        )
                      })}
                    </div>
                  </article>
                ))}
              </div>
            )
          )}
          {effectiveHandMode !== 'hidden' && !isSpectatingWinner && (
            <div
              className={`hand-cards ${isMultiRow ? 'multi-row' : 'fanned'}`}
              style={{ '--fan-overlap': fanOverlap } as CSSProperties}
              onPointerLeave={() => {
                lastHoveredCardIdRef.current = null
              }}
            >
              {handRows.map((row, rowIndex) => (
                <div
                  className="hand-row"
                  key={`row-${rowIndex}`}
                  style={{ zIndex: rowIndex + 1 }}
                >
                  {row.cards.map((card, cardInRowIndex) => {
                    const index = row.startIndex + cardInRowIndex
                    const isLocked = card.playable === false
                    const isSelectable = !isLocked
                    const isWeaker = !isLocked && beatingCardIds !== null && !beatingCardIds.has(card.id)
                    const isBeatable = !isLocked && beatingCardIds !== null && beatingCardIds.has(card.id)
                    const t = hand.length > 1 ? (index / (hand.length - 1)) * 2 - 1 : 0
                    const fanRotate = `${(t * maxFanAngle).toFixed(2)}deg`
                    const fanY = `${isMultiRow ? 0 : (t * t * 8).toFixed(1)}px`
                    const slotStyle = {
                      '--fan-rotate': fanRotate,
                      '--fan-y': fanY,
                      ...(isDealing ? { '--deal-delay': `${dealLeadMs + index * dealStepMs}ms`, '--deal-tilt': `${((index % 5) - 2) * 3}deg` } : {})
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
                          {isDealing && <span className="deal-card-back-face" aria-hidden="true" />}
                          <CardView card={card} weaker={isWeaker} beatable={isBeatable} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
        )}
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
                          {entry.inheritanceWin && <span className="history-badge warisan">👑 {text.room.warisanBadge}</span>}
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

function FlameLeaderIcon() {
  return (
    <svg className="flame-leader-icon" viewBox="0 0 24 26" aria-hidden="true">
      <path
        className="flame-outer-tongue"
        d="M12.8 1.4c.5 3.6-1.9 5.7-3.4 8-1.8 2.7-1.6 5.4.3 7.2-.6-1.9.2-3.7 1.9-4.9-.2 2.2 1.2 3.6 1.8 5.4.9 2.5-.5 5.3-3.1 6.4 5.5-.1 9.5-4.1 9.5-9.5 0-4.4-2.8-7.4-4.2-9.6-.5 1.5-1.2 2.4-2.3 2.9.6-1.8.6-3.9-.5-5.9Z"
        fill="#ff511c"
      />
      <path
        className="flame-mid-tongue"
        d="M11.6 5.2c-3.9 3.6-6.6 7.5-6.6 11.7 0 4.5 3.3 7.7 7.4 7.7 4 0 7-3.1 7-7.2 0-3.2-1.8-5.9-3.6-8-.2 1.5-1 2.5-2.1 3 .6-2.3.1-4.9-2.1-7.2Z"
        fill="#ff9224"
      />
      <path
        className="flame-core-tongue"
        d="M12.1 11.4c-1.8 2.1-3.1 4.2-3.1 6.5 0 2.5 1.7 4.4 3.8 4.4s3.7-1.8 3.7-4.2c0-1.9-1-3.4-2.1-4.8-.1.9-.6 1.5-1.2 1.8.3-1.2.1-2.5-1.1-3.7Z"
        fill="#fff199"
      />
    </svg>
  )
}

function NameFireAura() {
  return (
    <span className="seat-fire-aura" aria-hidden="true">
      <svg className="seat-fire-licks" viewBox="0 0 180 34" preserveAspectRatio="none">
        <path
          className="fire-lick-back"
          d="M0 34 Q10 12 20 26 T42 18 T66 25 T90 11 T114 24 T138 15 T160 25 T180 34 Z"
          fill="rgba(255, 74, 20, 0.34)"
        />
        <path
          className="fire-lick-front"
          d="M4 34 Q18 18 30 28 T56 14 T82 27 T106 16 T130 27 T154 17 T178 34 Z"
          fill="rgba(255, 178, 46, 0.28)"
        />
      </svg>
      <span className="seat-fire-ember e1" />
      <span className="seat-fire-ember e2" />
      <span className="seat-fire-ember e3" />
      <span className="seat-fire-ember e4" />
    </span>
  )
}

function LoserBadgeIcon() {
  return (
    <svg className="loser-skull-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 2.5c-5 0-8.5 3.5-8.5 8.2 0 2.9 1.3 5.2 3.4 6.6v3.2a1 1 0 0 0 1.5.86L10.5 20l1.5 1.3 1.5-1.3 2.1 1.36a1 1 0 0 0 1.5-.86v-3.2c2.1-1.4 3.4-3.7 3.4-6.6 0-4.7-3.5-8.2-8.5-8.2Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <path d="M7.8 9.6l2.6 2.6m0-2.6-2.6 2.6M13.6 9.6l2.6 2.6m0-2.6-2.6 2.6" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
    </svg>
  )
}

function Leaderboard({ rows }: { rows: LeaderboardEntry[] }) {
  return (
    <div className="leaderboard">
      {rows.map((row, index) => (
        <div className="leaderboard-row" key={row.playerId}>
          <b>{index === 0 && (row.points ?? 0) > 0 ? <CrownIcon /> : null}#{index + 1}</b>
          <span>{row.displayName}</span>
          <strong className={`leaderboard-points ${(row.points ?? 0) < 0 ? 'negative' : ''}`}>{text.leaderboard.points(row.points ?? 0)}</strong>
          <span className="leaderboard-record">{text.leaderboard.record(row.wins, row.losses)}</span>
        </div>
      ))}
    </div>
  )
}

function ChatBubbleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  )
}

function BurgerIcon() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" aria-hidden="true">
      <line x1="4" y1="7" x2="20" y2="7" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="17" x2="20" y2="17" />
    </svg>
  )
}

function RoomMenuOverlay({
  room,
  anchorRef,
  isHost,
  isHostSpectator,
  isPaused,
  inviteCopied,
  unreadChatCount,
  onClose,
  onOpenSoundboard,
  onOpenSettings,
  onOpenRoomSettings,
  onCopyInvite,
  onOpenChat,
  onOpenLeaderboard,
  onTogglePause,
  onToggleHostSpectator,
  onRestartRound,
  onLeaveRoom,
  onCloseRoom
}: {
  room: PublicRoomState
  anchorRef: { current: HTMLButtonElement | null }
  isHost: boolean
  isHostSpectator: boolean
  isPaused: boolean
  inviteCopied: boolean
  unreadChatCount: number
  onClose: () => void
  onOpenSoundboard: () => void
  onOpenSettings: () => void
  onOpenRoomSettings: () => void
  onCopyInvite: () => void
  onOpenChat: () => void
  onOpenLeaderboard: () => void
  onTogglePause: () => void
  onToggleHostSpectator: () => void
  onRestartRound: () => void
  onLeaveRoom: () => void
  onCloseRoom: () => void
}) {
  const [anchorPos, setAnchorPos] = useState<{ top: number; right: number }>(() => {
    const rect = anchorRef.current?.getBoundingClientRect()
    if (!rect || typeof window === 'undefined') return { top: 72, right: 20 }
    return {
      top: Math.max(12, Math.min(window.innerHeight - 220, Math.round(rect.bottom + 10))),
      right: Math.max(12, Math.round(window.innerWidth - rect.right))
    }
  })

  useEffect(() => {
    const updateAnchor = () => {
      const rect = anchorRef.current?.getBoundingClientRect()
      if (!rect) return
      setAnchorPos({
        top: Math.max(12, Math.min(window.innerHeight - 220, Math.round(rect.bottom + 10))),
        right: Math.max(12, Math.round(window.innerWidth - rect.right))
      })
    }
    updateAnchor()
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    window.addEventListener('resize', updateAnchor)
    window.addEventListener('scroll', updateAnchor, true)
    return () => {
      window.removeEventListener('keydown', handleKey)
      window.removeEventListener('resize', updateAnchor)
      window.removeEventListener('scroll', updateAnchor, true)
    }
  }, [anchorRef, onClose])

  const cardStyle = {
    top: `${anchorPos.top}px`,
    right: `${anchorPos.right}px`,
    maxHeight: `calc(100dvh - ${anchorPos.top + 16}px)`
  } as CSSProperties

  const overlay = (
    <div className="room-menu-backdrop" onClick={onClose}>
      <div
        className="panel room-menu-card"
        style={cardStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby="room-menu-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="drawer-header">
          <div>
            <p className="eyebrow">{room.displayName} · {text.room.code(room.joinCode)}</p>
            <h3 id="room-menu-title">{text.room.menuTitle}</h3>
          </div>
          <button type="button" className="ghost-button drawer-icon-btn" onClick={onClose} aria-label={text.room.closeDrawer}>
            ✕
          </button>
        </div>

        <div className="room-menu-group">
          <p className="room-menu-group-label">{text.room.menuGeneralGroup}</p>
          <div className="room-menu-grid">
            <button type="button" className="ghost-button room-menu-item" onClick={onOpenChat}>
              <span>{text.room.chatButton}</span>
              {unreadChatCount > 0 && <span className="chat-unread-pill">{unreadChatCount > 9 ? '9+' : unreadChatCount}</span>}
            </button>
            <button type="button" className="ghost-button room-menu-item" onClick={onOpenLeaderboard}>
              <span>{text.room.leaderboardButton}</span>
            </button>
            <button type="button" className="ghost-button room-menu-item" onClick={onCopyInvite}>
              <span>{inviteCopied ? text.room.inviteCopied : text.room.shareInvite}</span>
            </button>
            <button type="button" className="ghost-button room-menu-item" onClick={onOpenSoundboard}>
              <span>{text.room.uploadSoundboardButton}</span>
            </button>
            <button type="button" className="ghost-button room-menu-item room-menu-item-wide" onClick={onOpenSettings}>
              <span>{text.room.settingsButton}</span>
            </button>
          </div>
        </div>

        {isHost && (
          <div className="room-menu-group">
            <p className="room-menu-group-label">{text.room.menuHostGroup}</p>
            <div className="room-menu-grid">
              <button type="button" className="ghost-button room-menu-item room-menu-item-wide" onClick={onOpenRoomSettings}>
                <span>{text.room.roomConfigButton}</span>
                <span className="room-menu-meta">
                  {text.room.roomConfigSummary(room.settings.deckCount, room.settings.idleTimeoutSeconds)}
                </span>
              </button>
              <button
                type="button"
                className={`ghost-button room-menu-item room-menu-item-wide ${isHostSpectator ? 'tv-mode-menu-active' : ''}`}
                onClick={onToggleHostSpectator}
              >
                <span>{isHostSpectator ? text.room.joinAsPlayerButton : text.room.switchToTvModeButton}</span>
                {isHostSpectator && <span className="room-menu-tv-tag">{text.room.tvMenuActiveTag}</span>}
              </button>
              {room.status === 'inRound' && (
                <>
                  <button
                    type="button"
                    className={`ghost-button room-menu-item ${isPaused ? 'pause-active-btn' : ''}`}
                    onClick={onTogglePause}
                  >
                    <span>{isPaused ? text.room.resumeGameButton : text.room.pauseGameButton}</span>
                  </button>
                  <button
                    type="button"
                    className="ghost-button restart-button room-menu-item"
                    onClick={onRestartRound}
                    title={text.room.restartRoundHint}
                  >
                    <span>{text.room.restartRoundButton}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <div className="room-menu-group">
          <p className="room-menu-group-label">{text.room.menuDangerGroup}</p>
          <div className="room-menu-grid">
            <button
              type="button"
              className={`${isHost ? 'ghost-button' : 'danger-button room-menu-item-wide'} room-menu-item`}
              onClick={onLeaveRoom}
            >
              <span>{text.room.leaveButton}</span>
            </button>
            {isHost && (
              <button type="button" className="danger-button room-menu-item" onClick={onCloseRoom}>
                <span>{text.room.closeButton}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay
}

function RoomChatWidget({
  room,
  currentPlayerId,
  isSpectatorChatMode,
  messages,
  popups,
  open,
  unreadCount,
  onOpen,
  onClose,
  onSendMessage
}: {
  room: PublicRoomState
  currentPlayerId: string
  isSpectatorChatMode: boolean
  messages: RoomChatMessage[]
  popups: RoomChatMessage[]
  open: boolean
  unreadCount: number
  onOpen: () => void
  onClose: () => void
  onSendMessage: (text: string) => void
}) {
  const [draft, setDraft] = useState('')
  const [mobileViewportHeight, setMobileViewportHeight] = useState<number | null>(null)
  const [mobileKeyboardInset, setMobileKeyboardInset] = useState(0)
  const listRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!open) return
    const listEl = listRef.current
    if (listEl) listEl.scrollTop = listEl.scrollHeight
  }, [open, messages.length, mobileViewportHeight])

  useEffect(() => {
    if (!open) {
      setMobileViewportHeight(null)
      setMobileKeyboardInset(0)
      return
    }

    const syncMobileViewport = () => {
      if (window.innerWidth > 720) {
        setMobileViewportHeight(null)
        setMobileKeyboardInset(0)
        return
      }
      const vv = window.visualViewport
      if (!vv) {
        setMobileViewportHeight(window.innerHeight)
        setMobileKeyboardInset(0)
        return
      }
      const inset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))
      setMobileViewportHeight(Math.round(vv.height))
      setMobileKeyboardInset(inset)
    }

    syncMobileViewport()
    const vv = window.visualViewport
    vv?.addEventListener('resize', syncMobileViewport)
    vv?.addEventListener('scroll', syncMobileViewport)
    window.addEventListener('resize', syncMobileViewport)

    const shouldAutoFocus = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(hover: hover) and (pointer: fine)').matches
    const timer = shouldAutoFocus ? window.setTimeout(() => inputRef.current?.focus(), 40) : null
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => {
      if (timer !== null) window.clearTimeout(timer)
      vv?.removeEventListener('resize', syncMobileViewport)
      vv?.removeEventListener('scroll', syncMobileViewport)
      window.removeEventListener('resize', syncMobileViewport)
      window.removeEventListener('keydown', handleKey)
    }
  }, [open, onClose])

  function submitText(raw: string) {
    const cleaned = raw.trim()
    if (!cleaned) return
    onSendMessage(cleaned)
    setDraft('')
  }

  const formatTime = (timestamp: number) => {
    try {
      return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } catch {
      return ''
    }
  }

  const widget = (
    <>
      {open && <div className="room-chat-backdrop" onClick={onClose} aria-hidden="true" />}
      <div
        className={`room-chat-dock ${open ? 'is-open' : ''}`}
        style={open && mobileViewportHeight
          ? ({ '--chat-vv-height': `${mobileViewportHeight}px`, '--chat-kb-inset': `${mobileKeyboardInset}px` } as CSSProperties)
          : undefined}
      >
      {!open && popups.length > 0 && (
        <div className="chat-toast-stack" aria-live="polite">
          {popups.map((msg) => {
            const isLoser = Boolean(room.lastLoserPlayerId && room.lastLoserPlayerId === msg.playerId)
            const isFireLeader = Boolean(!isLoser && room.topLeaderPlayerId && room.topLeaderPlayerId === msg.playerId)
            return (
              <button
                type="button"
                key={msg.id}
                className={`chat-toast-bubble ${msg.spectatorOnly ? 'spectator' : ''}`}
                onClick={onOpen}
              >
                <span className="chat-toast-meta">
                  <strong className={isFireLeader ? 'chat-author-fire' : isLoser ? 'chat-author-loser' : undefined}>
                    {isFireLeader && '🔥 '}
                    {msg.displayName}
                  </strong>
                  {isLoser && <span className="chat-mini-loser">{text.room.playerListLoserBadge}</span>}
                  {msg.spectatorOnly && <span className="chat-mini-spec">{text.room.chatSpectatorBadge}</span>}
                </span>
                <span className="chat-toast-text">{msg.text}</span>
              </button>
            )
          })}
        </div>
      )}

      {open ? (
        <section className="panel room-chat-panel" role="dialog" aria-label={text.room.chatTitle}>
          <header className="room-chat-header">
            <div className="room-chat-title-group">
              <ChatBubbleIcon />
              <strong>{text.room.chatTitle}</strong>
              {isSpectatorChatMode && <span className="chat-mini-spec">{text.room.chatSpectatorBadge}</span>}
            </div>
            <button type="button" className="ghost-button drawer-icon-btn" onClick={onClose} aria-label={text.room.closeDrawer}>
              ✕
            </button>
          </header>

          {isSpectatorChatMode && (
            <div className="room-chat-spec-banner">
              <span>{text.room.chatSpectatorNotice}</span>
            </div>
          )}

          <div className="room-chat-messages" ref={listRef}>
            {messages.length === 0 ? (
              <p className="muted room-chat-empty">{text.room.chatEmpty}</p>
            ) : (
              messages.map((msg) => {
                const isSelf = msg.playerId === currentPlayerId
                const isLoser = Boolean(room.lastLoserPlayerId && room.lastLoserPlayerId === msg.playerId)
                const isFireLeader = Boolean(!isLoser && room.topLeaderPlayerId && room.topLeaderPlayerId === msg.playerId)
                return (
                  <div
                    key={msg.id}
                    className={`room-chat-item ${isSelf ? 'self' : ''} ${msg.spectatorOnly ? 'spectator' : ''}`}
                  >
                    <div className="room-chat-item-head">
                      <strong className={isFireLeader ? 'chat-author-fire' : isLoser ? 'chat-author-loser' : undefined}>
                        {isFireLeader && '🔥 '}
                        {msg.displayName}
                      </strong>
                      {isLoser && <span className="chat-mini-loser">{text.room.playerListLoserBadge}</span>}
                      {msg.spectatorOnly && <span className="chat-mini-spec">{text.room.chatSpectatorBadge}</span>}
                      <time className="room-chat-time">{formatTime(msg.sentAt)}</time>
                    </div>
                    <p className="room-chat-item-body">{msg.text}</p>
                  </div>
                )
              })
            )}
          </div>

          <div className="room-chat-quick-bar" role="group" aria-label="Quick chat">
            {text.room.quickChats.map((phrase) => (
              <button
                type="button"
                key={phrase}
                className="room-chat-quick-chip"
                onClick={() => submitText(phrase)}
              >
                {phrase}
              </button>
            ))}
          </div>

          <form
            className="room-chat-form"
            onSubmit={(event) => {
              event.preventDefault()
              submitText(draft)
            }}
          >
            <input
              ref={inputRef}
              value={draft}
              maxLength={160}
              placeholder={text.room.chatPlaceholder}
              onChange={(event) => setDraft(event.target.value)}
            />
            <button type="submit" className="primary-button room-chat-send-btn" disabled={!draft.trim()}>
              {text.room.chatSendButton}
            </button>
          </form>
        </section>
      ) : (
        <button type="button" className="chat-fab-btn" onClick={onOpen} aria-label={text.room.chatTitle}>
          <ChatBubbleIcon />
          <span>{text.room.chatButton}</span>
          {unreadCount > 0 && <span className="chat-unread-pill">{unreadCount > 9 ? '9+' : unreadCount}</span>}
        </button>
      )}
      </div>
    </>
  )

  return typeof document !== 'undefined' ? createPortal(widget, document.body) : widget
}

function RoomSettingsModal({
  room,
  onApply,
  onClose
}: {
  room: PublicRoomState
  onApply: (deckCount: number, idleTimeoutSeconds: number, applyNow: boolean) => void
  onClose: () => void
}) {
  const initialSource = room.pendingSettings ?? room.settings
  const [deckInput, setDeckInput] = useState(() => String(initialSource.deckCount))
  const [timerInput, setTimerInput] = useState(() => String(initialSource.idleTimeoutSeconds))

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [onClose])

  const parsedDeck = Math.round(Number(deckInput))
  const parsedTimer = Math.round(Number(timerInput))
  const validDeck = Number.isInteger(parsedDeck) && parsedDeck >= 1 && parsedDeck <= 60
  const validTimer = Number.isInteger(parsedTimer) && parsedTimer >= 3 && parsedTimer <= 300
  const isValid = validDeck && validTimer
  const onlineCount = room.players.filter((player) => player.online).length
  const canReloadNow = isValid && onlineCount >= 2

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="panel modal-card room-settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="room-settings-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="drawer-header">
          <div>
            <p className="eyebrow">{room.displayName}</p>
            <h3 id="room-settings-title">{text.room.roomConfigTitle}</h3>
          </div>
          <button type="button" className="ghost-button drawer-icon-btn" onClick={onClose} aria-label={text.room.closeDrawer}>
            ✕
          </button>
        </div>

        <p className="muted room-settings-desc">{text.room.roomConfigDesc}</p>

        <div className="room-settings-status-row">
          <span className="room-settings-current-pill">
            {text.room.roomConfigCurrent(room.settings.deckCount, room.settings.idleTimeoutSeconds)}
          </span>
          {room.pendingSettings && (
            <span className="room-pending-chip">
              {text.room.roomConfigPendingBadge(room.pendingSettings.deckCount, room.pendingSettings.idleTimeoutSeconds)}
            </span>
          )}
        </div>

        <div className="room-settings-fields">
          <div className="room-settings-field-group">
            <label htmlFor="room-config-decks">{text.room.roomConfigDeckLabel}</label>
            <input
              id="room-config-decks"
              type="number"
              min={1}
              max={60}
              value={deckInput}
              onChange={(event) => setDeckInput(event.target.value)}
            />
            <div className="room-settings-presets">
              {[1, 2, 3, 4].map((preset) => (
                <button
                  type="button"
                  key={preset}
                  className={`room-preset-chip ${parsedDeck === preset ? 'active' : ''}`}
                  onClick={() => setDeckInput(String(preset))}
                >
                  {preset} Deck
                </button>
              ))}
            </div>
          </div>

          <div className="room-settings-field-group">
            <label htmlFor="room-config-timer">{text.room.roomConfigTimerLabel}</label>
            <input
              id="room-config-timer"
              type="number"
              min={3}
              max={300}
              value={timerInput}
              onChange={(event) => setTimerInput(event.target.value)}
            />
            <div className="room-settings-presets">
              {[10, 15, 20, 30].map((preset) => (
                <button
                  type="button"
                  key={preset}
                  className={`room-preset-chip ${parsedTimer === preset ? 'active' : ''}`}
                  onClick={() => setTimerInput(String(preset))}
                >
                  {preset}s
                </button>
              ))}
            </div>
          </div>
        </div>

        {onlineCount < 2 && (
          <p className="room-settings-hint">{text.room.roomConfigNeedTwoPlayers}</p>
        )}

        <div className="modal-actions room-settings-actions">
          <button
            type="button"
            className="ghost-button"
            disabled={!isValid}
            onClick={() => {
              if (isValid) onApply(parsedDeck, parsedTimer, false)
            }}
          >
            {text.room.roomConfigNextGameButton}
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={!canReloadNow}
            onClick={() => {
              if (canReloadNow) onApply(parsedDeck, parsedTimer, true)
            }}
          >
            {text.room.roomConfigReloadNowButton}
          </button>
        </div>
      </div>
    </div>
  )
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
  cardVoiceEnabled,
  volume,
  bgmEnabled,
  bgmVolume,
  snowfallEnabled,
  currentPlayerName,
  onRenamePlayer,
  onToggleMuted,
  onToggleCardVoice,
  onChangeVolume,
  onToggleBgm,
  onChangeBgmVolume,
  onToggleSnowfall,
  onClose
}: {
  muted: boolean
  cardVoiceEnabled: boolean
  volume: number
  bgmEnabled: boolean
  bgmVolume: number
  snowfallEnabled: boolean
  currentPlayerName?: string
  onRenamePlayer?: (nextName: string) => void
  onToggleMuted: () => void
  onToggleCardVoice: () => void
  onChangeVolume: (value: number) => void
  onToggleBgm: () => void
  onChangeBgmVolume: (value: number) => void
  onToggleSnowfall: () => void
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
            <label className="checkbox settings-toggle">
              <input type="checkbox" checked={cardVoiceEnabled && !muted} disabled={muted} onChange={onToggleCardVoice} />
              <span>{text.room.cardVoiceEnabledLabel}</span>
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
          <div className="settings-section">
            <label className="checkbox settings-toggle">
              <input type="checkbox" checked={snowfallEnabled} onChange={onToggleSnowfall} />
              <span>{text.room.snowfallEnabledLabel}</span>
            </label>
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

  const fireSrc = getPreloadedAssetObjectUrl('/effects/poker-fire.mp4') ?? '/effects/poker-fire.mp4'

  return (
    <div className="screen-fire-overlay" key={fireKey} aria-hidden="true">
      <video
        ref={videoRef}
        className="screen-fire-source"
        src={fireSrc}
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
      setTrimEnd(Number(Math.min(10, result.duration).toFixed(1)))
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
    if (nextEnd - nextStart > 10) nextEnd = Number(Math.min(decoded.duration, nextStart + 10).toFixed(1))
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
    if (nextEnd - nextStart > 10) nextStart = Number(Math.max(0, nextEnd - 10).toFixed(1))
    if (nextEnd - nextStart < minLen) nextStart = Number(Math.max(0, nextEnd - minLen).toFixed(1))
    setTrimStart(nextStart)
    setTrimEnd(nextEnd)
  }

  function jumpToRatio(ratio: number) {
    if (!decoded) return
    stopPreview()
    const currentLen = Math.min(10, Math.max(0.2, trimEnd - trimStart))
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
    if (!file || !decoded || !name.trim() || clipDuration <= 0 || clipDuration > 10) return
    stopPreview()
    setUploading(true)
    setUploadError('')
    try {
      const isUntrimmedOriginal =
        decoded.duration <= 10 &&
        trimStart === 0 &&
        Math.abs(trimEnd - decoded.duration) < 0.08 &&
        file.size <= 2 * 1024 * 1024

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
              <p className={`duration-status ${decoded.duration > 10 ? 'trim-needed' : 'valid'}`}>
                {decoded.duration > 10 ? text.room.soundTrimNotice(decoded.duration) : text.room.soundDetectedDuration(decoded.duration)}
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
              <p className={`duration-status ${clipDuration > 10 ? 'invalid' : 'valid'}`}>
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
              disabled={uploading || !file || !decoded || !name.trim() || clipDuration <= 0 || clipDuration > 10}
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
