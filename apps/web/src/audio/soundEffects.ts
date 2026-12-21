import type { Card, Combination, Rank } from '@pokeran/game'
import { fetchCachedArrayBuffer, getPreloadedAssetObjectUrl } from '../assets/gameAssets.ts'

const MUTE_STORAGE_KEY = 'pokeran:soundMuted'
const VOLUME_STORAGE_KEY = 'pokeran:soundVolume'
const CLIP_VOLUMES_STORAGE_KEY = 'pokeran:clipVolumes'
const MUTED_SOUNDBOARD_PLAYERS_STORAGE_KEY = 'pokeran:mutedSoundboardPlayers'
const BGM_ENABLED_STORAGE_KEY = 'pokeran:bgmEnabled'
const BGM_VOLUME_STORAGE_KEY = 'pokeran:bgmVolume'
const CARD_VOICE_ENABLED_STORAGE_KEY = 'pokeran:cardVoiceEnabled'

let audioContext: AudioContext | null = null
let masterGainNode: GainNode | null = null
let mediaGainNode: GainNode | null = null
let voiceBusNode: GainNode | null = null
let compressorNode: DynamicsCompressorNode | null = null
let noiseBuffer: AudioBuffer | null = null
let bgmAudio: HTMLAudioElement | null = null
let hasUserInteracted = false
const activeClipGains = new Map<string, Set<GainNode>>()
let bgmEnabled = (() => {
  try {
    return window.localStorage.getItem(BGM_ENABLED_STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
})()
let bgmVolumePercent = (() => {
  try {
    const raw = window.localStorage.getItem(BGM_VOLUME_STORAGE_KEY)
    if (raw === null) return 100
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? Math.min(100, Math.max(0, Math.round(parsed))) : 100
  } catch {
    return 100
  }
})()
let muted = (() => {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
})()
let cardVoiceEnabled = (() => {
  try {
    return window.localStorage.getItem(CARD_VOICE_ENABLED_STORAGE_KEY) !== 'false'
  } catch {
    return true
  }
})()
let volumePercent = (() => {
  try {
    const raw = window.localStorage.getItem(VOLUME_STORAGE_KEY)
    if (raw === null) return 100
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? Math.min(150, Math.max(0, Math.round(parsed))) : 100
  } catch {
    return 100
  }
})()

function currentGainValue(): number {
  if (muted || volumePercent <= 0) return 0
  return (volumePercent / 100) * 2.8
}

function currentMediaGainValue(): number {
  if (muted || volumePercent <= 0) return 0
  return Math.min(1.5, Math.max(0, volumePercent / 100))
}

function currentVoiceGainValue(): number {
  if (muted || volumePercent <= 0) return 0
  return Math.min(1.6, Math.max(0, (volumePercent / 100) * 1.18))
}

function perceptualClipGain(percent: number): number {
  if (percent <= 0) return 0
  const ratio = Math.min(1.5, Math.max(0, percent / 100))
  return Math.pow(ratio, 1.8)
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AudioCtx = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return null
  if (!audioContext) {
    audioContext = new AudioCtx()
    compressorNode = audioContext.createDynamicsCompressor()
    compressorNode.threshold.setValueAtTime(-12, audioContext.currentTime)
    compressorNode.knee.setValueAtTime(10, audioContext.currentTime)
    compressorNode.ratio.setValueAtTime(6, audioContext.currentTime)
    compressorNode.attack.setValueAtTime(0.003, audioContext.currentTime)
    compressorNode.release.setValueAtTime(0.12, audioContext.currentTime)

    masterGainNode = audioContext.createGain()
    masterGainNode.gain.setValueAtTime(currentGainValue(), audioContext.currentTime)
    masterGainNode.connect(compressorNode)
    compressorNode.connect(audioContext.destination)

    mediaGainNode = audioContext.createGain()
    mediaGainNode.gain.setValueAtTime(currentMediaGainValue(), audioContext.currentTime)
    mediaGainNode.connect(audioContext.destination)

    voiceBusNode = audioContext.createGain()
    voiceBusNode.gain.setValueAtTime(currentVoiceGainValue(), audioContext.currentTime)
    voiceBusNode.connect(audioContext.destination)
  }
  if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {})
  return audioContext
}

function getOutputNode(ctx: AudioContext): AudioNode {
  return masterGainNode ?? ctx.destination
}

function getMediaOutputNode(ctx: AudioContext): AudioNode {
  return mediaGainNode ?? ctx.destination
}

function getVoiceOutputNode(ctx: AudioContext): AudioNode {
  return voiceBusNode ?? ctx.destination
}

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer
  const length = Math.floor(ctx.sampleRate * 1.25)
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let index = 0; index < length; index += 1) {
    data[index] = Math.random() * 2 - 1
  }
  noiseBuffer = buffer
  return buffer
}

export function isSoundMuted(): boolean {
  return muted
}

export function getSoundVolume(): number {
  return volumePercent
}

export function setSoundMuted(nextMuted: boolean): void {
  muted = nextMuted
  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, String(nextMuted))
  } catch {
    // ignore storage errors
  }
  if (audioContext && masterGainNode) {
    masterGainNode.gain.setValueAtTime(currentGainValue(), audioContext.currentTime)
  }
  if (audioContext && mediaGainNode) {
    mediaGainNode.gain.setValueAtTime(currentMediaGainValue(), audioContext.currentTime)
  }
  if (audioContext && voiceBusNode) {
    voiceBusNode.gain.setValueAtTime(currentVoiceGainValue(), audioContext.currentTime)
  }
  if (!nextMuted) unlockAudio()
}

export function setSoundVolume(nextPercent: number): void {
  volumePercent = Math.min(150, Math.max(0, Math.round(nextPercent)))
  try {
    window.localStorage.setItem(VOLUME_STORAGE_KEY, String(volumePercent))
  } catch {
    // ignore storage errors
  }
  if (audioContext && masterGainNode) {
    masterGainNode.gain.setValueAtTime(currentGainValue(), audioContext.currentTime)
  }
  if (audioContext && mediaGainNode) {
    mediaGainNode.gain.setValueAtTime(currentMediaGainValue(), audioContext.currentTime)
  }
  if (audioContext && voiceBusNode) {
    voiceBusNode.gain.setValueAtTime(currentVoiceGainValue(), audioContext.currentTime)
  }
  if (!muted && volumePercent > 0) unlockAudio()
}

let clipVolumes: Record<string, number> = (() => {
  try {
    const raw = window.localStorage.getItem(CLIP_VOLUMES_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) as Record<string, unknown> : {}
    const out: Record<string, number> = {}
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'number' && Number.isFinite(value)) {
        out[key] = Math.min(150, Math.max(0, Math.round(value)))
      }
    }
    return out
  } catch {
    return {}
  }
})()

export function getClipVolume(clipId: string, fallbackPercent = 100): number {
  const stored = clipVolumes[clipId]
  if (typeof stored === 'number' && Number.isFinite(stored)) return stored
  return Math.min(150, Math.max(0, Math.round(fallbackPercent)))
}

export function getAllClipVolumes(): Record<string, number> {
  return { ...clipVolumes }
}

export function setClipVolume(clipId: string, nextPercent: number): number {
  const clamped = Math.min(150, Math.max(0, Math.round(nextPercent)))
  clipVolumes = { ...clipVolumes, [clipId]: clamped }
  try {
    window.localStorage.setItem(CLIP_VOLUMES_STORAGE_KEY, JSON.stringify(clipVolumes))
  } catch {
    // ignore storage errors
  }
  const gains = activeClipGains.get(clipId)
  if (gains && audioContext) {
    const nextGain = perceptualClipGain(clamped)
    for (const gainNode of gains) {
      gainNode.gain.setValueAtTime(nextGain, audioContext.currentTime)
    }
  }
  return clamped
}

let pokerFireBuffer: AudioBuffer | null = null
let pokerFireLoadPromise: Promise<AudioBuffer | null> | null = null
let yourTurnVoiceBuffer: AudioBuffer | null = null
let yourTurnVoiceLoadPromise: Promise<AudioBuffer | null> | null = null
let mutedSoundboardPlayerIds: Set<string> = (() => {
  try {
    const raw = window.localStorage.getItem(MUTED_SOUNDBOARD_PLAYERS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : []
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [])
  } catch {
    return new Set<string>()
  }
})()

export function getMutedSoundboardPlayerIds(): string[] {
  return [...mutedSoundboardPlayerIds]
}

export function toggleMutedSoundboardPlayer(playerId: string): string[] {
  if (mutedSoundboardPlayerIds.has(playerId)) {
    mutedSoundboardPlayerIds.delete(playerId)
  } else {
    mutedSoundboardPlayerIds.add(playerId)
  }
  try {
    window.localStorage.setItem(MUTED_SOUNDBOARD_PLAYERS_STORAGE_KEY, JSON.stringify([...mutedSoundboardPlayerIds]))
  } catch {
    // ignore storage errors
  }
  return [...mutedSoundboardPlayerIds]
}

export function preloadYourTurnVoice(): Promise<AudioBuffer | null> {
  if (yourTurnVoiceBuffer) return Promise.resolve(yourTurnVoiceBuffer)
  if (yourTurnVoiceLoadPromise) return yourTurnVoiceLoadPromise
  const ctx = getAudioContext()
  if (!ctx) return Promise.resolve(null)
  yourTurnVoiceLoadPromise = fetchCachedArrayBuffer('/audio/your-turn.m4a')
    .then((raw) => (raw ? ctx.decodeAudioData(raw.slice(0)) : null))
    .then((decoded) => {
      if (decoded) yourTurnVoiceBuffer = decoded
      return decoded
    })
    .catch(() => null)
    .finally(() => {
      yourTurnVoiceLoadPromise = null
    })
  return yourTurnVoiceLoadPromise
}

export function preloadPokerFireSfx(): Promise<AudioBuffer | null> {
  if (pokerFireBuffer) return Promise.resolve(pokerFireBuffer)
  if (pokerFireLoadPromise) return pokerFireLoadPromise
  const ctx = getAudioContext()
  if (!ctx) return Promise.resolve(null)
  pokerFireLoadPromise = fetchCachedArrayBuffer('/effects/poker-fire-audio.mp4')
    .then((raw) => (raw ? ctx.decodeAudioData(raw.slice(0)) : null))
    .then((decoded) => {
      if (decoded) pokerFireBuffer = decoded
      return decoded
    })
    .catch(() => null)
    .finally(() => {
      pokerFireLoadPromise = null
    })
  return pokerFireLoadPromise
}

const BGM_ASSET_URL = '/audio/pokerun.m4a'
let bgmUsingBlobSrc = false

function getBacksoundAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null
  const preloadedUrl = getPreloadedAssetObjectUrl(BGM_ASSET_URL)
  if (!bgmAudio) {
    bgmAudio = new Audio(preloadedUrl ?? BGM_ASSET_URL)
    bgmUsingBlobSrc = Boolean(preloadedUrl)
    bgmAudio.loop = true
    bgmAudio.preload = 'auto'
  } else if (preloadedUrl && !bgmUsingBlobSrc && bgmAudio.paused) {
    bgmAudio.src = preloadedUrl
    bgmUsingBlobSrc = true
  }
  return bgmAudio
}

function targetBgmGain(): number {
  if (!bgmEnabled || bgmVolumePercent <= 0) return 0
  return Math.min(1, Math.pow(bgmVolumePercent / 100, 1.8) * 0.55)
}

export function syncBacksoundPlayback(): void {
  const nextVolume = targetBgmGain()
  if (nextVolume <= 0) {
    if (bgmAudio) {
      bgmAudio.volume = 0
      bgmAudio.pause()
    }
    return
  }
  const audio = getBacksoundAudio()
  if (!audio) return
  audio.volume = nextVolume
  if (hasUserInteracted && audio.paused) {
    void audio.play().catch(() => {})
  }
}

export function isBacksoundEnabled(): boolean {
  return bgmEnabled
}

export function isCardVoiceEnabled(): boolean {
  return cardVoiceEnabled
}

export function setCardVoiceEnabled(nextEnabled: boolean): void {
  cardVoiceEnabled = nextEnabled
  try {
    window.localStorage.setItem(CARD_VOICE_ENABLED_STORAGE_KEY, String(nextEnabled))
  } catch {
    // ignore storage errors
  }
  if (!nextEnabled) {
    stopActiveCardVoice()
  } else if (!muted) {
    unlockAudio()
  }
}

export function getBacksoundVolume(): number {
  return bgmVolumePercent
}

export function setBacksoundEnabled(nextEnabled: boolean): void {
  hasUserInteracted = true
  bgmEnabled = nextEnabled
  try {
    window.localStorage.setItem(BGM_ENABLED_STORAGE_KEY, String(nextEnabled))
  } catch {
    // ignore storage errors
  }
  syncBacksoundPlayback()
}

export function setBacksoundVolume(nextPercent: number): void {
  hasUserInteracted = true
  bgmVolumePercent = Math.min(100, Math.max(0, Math.round(nextPercent)))
  try {
    window.localStorage.setItem(BGM_VOLUME_STORAGE_KEY, String(bgmVolumePercent))
  } catch {
    // ignore storage errors
  }
  syncBacksoundPlayback()
}

export function unlockAudio(): void {
  hasUserInteracted = true
  syncBacksoundPlayback()
  if (muted) return
  getAudioContext()
  void preloadPokerFireSfx()
  void preloadYourTurnVoice()
}

function playNoiseBurst(duration: number, frequency: number, q: number, gainPeak: number, delay = 0, gainScale = 1): void {
  if (muted || volumePercent <= 0 || gainScale <= 0) return
  const ctx = getAudioContext()
  if (!ctx) return

  const start = ctx.currentTime + delay
  const source = ctx.createBufferSource()
  source.buffer = getNoiseBuffer(ctx)

  const filter = ctx.createBiquadFilter()
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(frequency, start)
  filter.Q.setValueAtTime(q, start)

  const scaledPeak = Math.max(0.0001, gainPeak * gainScale)
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(scaledPeak, start + 0.006)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)

  source.connect(filter)
  filter.connect(gain)
  gain.connect(getOutputNode(ctx))
  source.start(start)
  source.stop(start + duration + 0.01)
}

function playTone(
  type: OscillatorType,
  startFreq: number,
  endFreq: number,
  duration: number,
  gainPeak: number,
  delay = 0,
  gainScale = 1
): void {
  if (muted || volumePercent <= 0 || gainScale <= 0) return
  const ctx = getAudioContext()
  if (!ctx) return

  const start = ctx.currentTime + delay
  const osc = ctx.createOscillator()
  osc.type = type
  osc.frequency.setValueAtTime(startFreq, start)
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), start + duration)
  }

  const scaledPeak = Math.max(0.0001, gainPeak * gainScale)
  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.exponentialRampToValueAtTime(scaledPeak, start + 0.008)
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)

  osc.connect(gain)
  gain.connect(getOutputNode(ctx))
  osc.start(start)
  osc.stop(start + duration + 0.015)
}

/** Authentic 4-stage casino shuffle foley (~1.34s): split on felt -> thumb riffle -> bridge waterfall -> square-up tap. */
export function playShuffleRiffleSound(): void {
  if (muted || volumePercent <= 0) return

  // 1. Cut & split deck onto felt (0.00s - 0.30s)
  playNoiseBurst(0.17, 1280, 1.35, 0.085, 0.02)
  playTone('sine', 148, 56, 0.085, 0.11, 0.18)
  playNoiseBurst(0.048, 860, 1.6, 0.085, 0.18)
  playTone('sine', 156, 60, 0.085, 0.11, 0.25)
  playNoiseBurst(0.048, 940, 1.6, 0.085, 0.25)

  // 2. Thumb riffle interleave (0.37s - 0.85s): accelerating linen card snaps
  const riffleOffsets = [0.37, 0.425, 0.47, 0.508, 0.542, 0.573, 0.602, 0.63, 0.658, 0.688, 0.72, 0.756, 0.796, 0.842]
  riffleOffsets.forEach((delay, idx) => {
    const progress = idx / (riffleOffsets.length - 1)
    const snapFreq = 1520 + progress * 1420 + (idx % 2) * 130
    const gain = 0.095 + Math.sin(progress * Math.PI) * 0.065
    playNoiseBurst(0.034, snapFreq, 2.5, gain, delay)
    playTone('triangle', 235 + progress * 110, 122, 0.028, 0.032, delay)
  })

  // 3. Casino waterfall bridge cascade (0.91s - 1.17s)
  playNoiseBurst(0.25, 960, 0.85, 0.115, 0.92)
  const bridgeCount = 16
  for (let i = 0; i < bridgeCount; i += 1) {
    const progress = i / (bridgeCount - 1)
    const delay = 0.91 + i * 0.0155
    const flutterFreq = 2250 + progress * 1350
    playNoiseBurst(0.024, flutterFreq, 2.9, 0.075 + (1 - Math.abs(progress - 0.5)) * 0.04, delay)
  }

  // 4. Crisp double square-up tap on table before dealing (1.22s - 1.31s)
  playTone('triangle', 188, 68, 0.075, 0.13, 1.22)
  playNoiseBurst(0.042, 1420, 1.9, 0.12, 1.22)
  playTone('triangle', 205, 76, 0.07, 0.11, 1.29)
  playNoiseBurst(0.038, 1580, 2.0, 0.1, 1.29)
}

/** Crisp card slide-and-snap flick when dealing a card from the deck onto the hand. */
export function playDealSound(pitchOffset = 0): void {
  const centerFreq = 1980 + (pitchOffset % 6) * 135
  playNoiseBurst(0.052, centerFreq, 2.1, 0.145)
  playNoiseBurst(0.024, centerFreq + 950, 3.1, 0.06, 0.012)
  playTone('triangle', 330 + (pitchOffset % 4) * 24, 155, 0.038, 0.032)
}

/** Subtle tactile tick when selecting or deselecting a card. */
export function playCardSelectSound(): void {
  playNoiseBurst(0.025, 2600, 3.0, 0.06)
  playTone('sine', 520, 620, 0.03, 0.035)
}

let lastCardHoverAtMs = 0

/** Soft, silky card-fanning flick when sweeping/hovering across cards in hand. */
export function playCardHoverSound(cardIndex = 0, totalCards = 1): void {
  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now()
  if (nowMs - lastCardHoverAtMs < 26) return
  lastCardHoverAtMs = nowMs

  const ratio = totalCards > 1 ? Math.min(1, Math.max(0, cardIndex / (totalCards - 1))) : 0.5
  const brushFreq = 2050 + ratio * 1250
  const toneStart = 390 + ratio * 240
  const toneEnd = toneStart * 1.12
  playNoiseBurst(0.018, brushFreq, 2.5, 0.036)
  playTone('sine', toneStart, toneEnd, 0.024, 0.02)
}

/** Card slap on felt when cards are played. */
export function playCardsPlayedSound(isBomb = false): void {
  if (isBomb) {
    playNoiseBurst(0.14, 900, 1.1, 0.28)
    playTone('triangle', 180, 52, 0.22, 0.24)
    playTone('sawtooth', 260, 95, 0.16, 0.08, 0.02)
    return
  }
  playNoiseBurst(0.075, 1450, 1.5, 0.18)
  playTone('triangle', 210, 95, 0.08, 0.12)
}

function startFireBuffer(ctx: AudioContext, buffer: AudioBuffer): void {
  const source = ctx.createBufferSource()
  source.buffer = buffer

  // Roll off harsh high frequencies so the fire whoosh sounds warm and unobtrusive
  const lowpass = ctx.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.setValueAtTime(1900, ctx.currentTime)
  lowpass.Q.setValueAtTime(0.65, ctx.currentTime)

  const duration = Math.min(2.6, Math.max(0.5, buffer.duration))
  const now = ctx.currentTime
  const env = ctx.createGain()
  env.gain.setValueAtTime(0.0001, now)
  env.gain.linearRampToValueAtTime(0.14, now + 0.14)
  env.gain.setValueAtTime(0.14, now + Math.max(0.2, duration - 0.5))
  env.gain.exponentialRampToValueAtTime(0.0001, now + duration)

  source.connect(lowpass)
  lowpass.connect(env)
  env.connect(getOutputNode(ctx))
  source.start(now, 0, duration)
}

/** Soft, warm fire whoosh when Poker (2) is played. */
export function playPokerFireSfx(): void {
  if (muted || volumePercent <= 0) return
  const ctx = getAudioContext()
  if (!ctx) return

  if (pokerFireBuffer) {
    startFireBuffer(ctx, pokerFireBuffer)
    return
  }

  void preloadPokerFireSfx().then((buffer) => {
    if (muted || volumePercent <= 0) return
    if (buffer) {
      const freshCtx = getAudioContext()
      if (!freshCtx) return
      startFireBuffer(freshCtx, buffer)
      return
    }
    playNoiseBurst(0.85, 420, 0.75, 0.08, 0)
    playTone('sine', 110, 58, 0.55, 0.06, 0)
  })
}

/** Warm, refined orchestral chime + velvet bass swell when an opponent plays Poker (2). */
export function playPokerGrandSound(): void {
  playTone('sine', 130.81, 65.41, 0.62, 0.09, 0)
  playTone('triangle', 261.63, 261.63, 0.5, 0.055, 0)
  playTone('triangle', 392.0, 392.0, 0.52, 0.05, 0.05)
  playTone('sine', 523.25, 523.25, 0.6, 0.055, 0.1)
  playTone('sine', 587.33, 587.33, 0.6, 0.04, 0.14)
  playTone('triangle', 659.25, 659.25, 0.64, 0.048, 0.18)
  playTone('sine', 783.99, 783.99, 0.68, 0.05, 0.22)
  playTone('sine', 1046.5, 1046.5, 0.72, 0.042, 0.28)
}

/** Soft low tap when a player skips/passes. */
export function playPassSound(): void {
  playTone('sine', 340, 210, 0.11, 0.08)
  playNoiseBurst(0.045, 780, 1.8, 0.05)
}

const NATURAL_RUN_ORDER: Rank[] = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
const cardVoiceBufferCache = new Map<string, AudioBuffer>()
const cardVoiceInflight = new Map<string, Promise<AudioBuffer | null>>()
let activeCardVoice: { source: AudioBufferSourceNode; gain: GainNode; endsAt: number } | null = null
let cardVoiceGeneration = 0
let pendingCardVoiceReservedUntil = 0

function stopActiveCardVoice(): void {
  pendingCardVoiceReservedUntil = 0
  if (!activeCardVoice) return
  const current = activeCardVoice
  activeCardVoice = null
  try {
    if (audioContext) {
      const now = audioContext.currentTime
      current.gain.gain.cancelScheduledValues(now)
      current.gain.gain.setValueAtTime(Math.max(0.0001, current.gain.gain.value), now)
      current.gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.025)
      current.source.stop(now + 0.03)
    } else {
      current.source.stop()
    }
  } catch {
    // source already ended
  }
}

export function getCardVoiceClipKey(combination: Combination): string | null {
  const { cards, type, highRank, isBomb } = combination
  if (!cards || cards.length === 0) return null

  if (isBomb || type === 'bomb') {
    const sameRank = new Set(cards.map((c) => c.rank)).size === 1
    if (sameRank) return `bomb_four_${cards[0].rank}`
    const sameSuit = new Set(cards.map((c) => c.suit)).size === 1
    return sameSuit ? `bomb_run_${cards[0].suit}` : 'bomb_run_mixed'
  }
  if (type === 'single') {
    return `single_${cards[0].rank}_${cards[0].suit}`
  }
  if (type === 'double') {
    return `double_${highRank}`
  }
  if (type === 'triple') {
    return `triple_${highRank}`
  }
  if (type === 'four') {
    return `four_${highRank}`
  }
  if (type === 'run') {
    const sorted = [...cards].sort((a, b) => NATURAL_RUN_ORDER.indexOf(a.rank) - NATURAL_RUN_ORDER.indexOf(b.rank))
    const lowRank = sorted[0]?.rank
    const topRank = sorted[sorted.length - 1]?.rank
    const suit = sorted[0]?.suit
    if (!lowRank || !topRank || !suit) return null
    return `run_${lowRank}_${topRank}_${suit}`
  }
  return null
}

const MAX_VOICE_DECODE_CONCURRENCY = 3
const queuedVoiceKeys: string[] = []
const queuedVoiceKeySet = new Set<string>()
let activeVoicePreloads = 0

function drainVoicePreloadQueue(): void {
  while (activeVoicePreloads < MAX_VOICE_DECODE_CONCURRENCY && queuedVoiceKeys.length > 0) {
    const nextKey = queuedVoiceKeys.shift()
    if (!nextKey) continue
    queuedVoiceKeySet.delete(nextKey)
    if (cardVoiceBufferCache.has(nextKey) || cardVoiceInflight.has(nextKey)) continue
    activeVoicePreloads += 1
    void loadCardVoiceBuffer(nextKey).finally(() => {
      activeVoicePreloads = Math.max(0, activeVoicePreloads - 1)
      drainVoicePreloadQueue()
    })
  }
}

function enqueueVoicePreloadKeys(keys: Iterable<string>): void {
  for (const key of keys) {
    if (cardVoiceBufferCache.has(key) || cardVoiceInflight.has(key) || queuedVoiceKeySet.has(key)) continue
    queuedVoiceKeySet.add(key)
    queuedVoiceKeys.push(key)
  }
  drainVoicePreloadQueue()
}

function loadCardVoiceBuffer(clipKey: string): Promise<AudioBuffer | null> {
  const cached = cardVoiceBufferCache.get(clipKey)
  if (cached) return Promise.resolve(cached)
  const inflight = cardVoiceInflight.get(clipKey)
  if (inflight) return inflight
  const ctx = getAudioContext()
  if (!ctx) return Promise.resolve(null)

  const promise = fetchCachedArrayBuffer(`/audio/cards/${encodeURIComponent(clipKey)}.m4a`)
    .then((raw) => (raw ? ctx.decodeAudioData(raw.slice(0)) : null))
    .then((decoded) => {
      if (decoded) cardVoiceBufferCache.set(clipKey, decoded)
      return decoded
    })
    .catch(() => null)
    .finally(() => {
      cardVoiceInflight.delete(clipKey)
    })

  cardVoiceInflight.set(clipKey, promise)
  return promise
}

export function preloadHandCardVoices(hand: Card[]): void {
  if (muted || !cardVoiceEnabled || !audioContext) return
  const keys = new Set<string>()
  const rankCounts = new Map<Rank, number>()
  for (const card of hand) {
    if (card.playable === false) continue
    keys.add(`single_${card.rank}_${card.suit}`)
    rankCounts.set(card.rank, (rankCounts.get(card.rank) ?? 0) + 1)
  }
  for (const [rank, count] of rankCounts.entries()) {
    if (count >= 2) keys.add(`double_${rank}`)
    if (count >= 3) keys.add(`triple_${rank}`)
    if (count >= 4) {
      keys.add(`four_${rank}`)
      keys.add(`bomb_four_${rank}`)
    }
  }
  enqueueVoicePreloadKeys(keys)
}

const ALL_BOMB_VOICE_KEYS = [
  'bomb_four_3', 'bomb_four_4', 'bomb_four_5', 'bomb_four_6', 'bomb_four_7',
  'bomb_four_8', 'bomb_four_9', 'bomb_four_10', 'bomb_four_J', 'bomb_four_Q',
  'bomb_four_K', 'bomb_four_A', 'bomb_four_2',
  'bomb_run_spades', 'bomb_run_hearts', 'bomb_run_diamonds', 'bomb_run_clubs',
  'bomb_run_mixed'
] as const

/** Preloads bomb voice clips during the 10s bombWindow so victims hear the bomb callout at 0ms lag. */
export function preloadBombCardVoices(): void {
  if (muted || !cardVoiceEnabled || !audioContext) return
  enqueueVoicePreloadKeys(ALL_BOMB_VOICE_KEYS)
}

/** Returns delay (in seconds) that waits until any active/pending card voice announcement finishes cleanly. */
export function getPostCardVoiceDelay(minDelaySeconds: number, fallbackWhenVoiceOff = 0.1): number {
  if (muted || !cardVoiceEnabled || volumePercent <= 0) return fallbackWhenVoiceOff
  const ctx = getAudioContext()
  if (!ctx) return minDelaySeconds
  const activeEnd = Math.max(activeCardVoice?.endsAt ?? 0, pendingCardVoiceReservedUntil)
  const remaining = activeEnd > ctx.currentTime ? (activeEnd - ctx.currentTime + 0.08) : 0
  return Math.max(minDelaySeconds, remaining)
}

/** Female English casino dealer voice announcing the played card combination (with automatic cutoff on rapid plays). */
export function announceCardCombination(combination: Combination, delaySeconds = 0.03): boolean {
  if (muted || !cardVoiceEnabled || volumePercent <= 0) return false
  const clipKey = getCardVoiceClipKey(combination)
  if (!clipKey) return false
  const ctx = getAudioContext()
  if (!ctx) return false

  cardVoiceGeneration += 1
  const gen = cardVoiceGeneration
  stopActiveCardVoice()

  const startPlayback = (buffer: AudioBuffer, extraDelay = 0) => {
    if (gen !== cardVoiceGeneration || muted || !cardVoiceEnabled || volumePercent <= 0) return
    const playCtx = getAudioContext()
    if (!playCtx) return
    const startAt = playCtx.currentTime + Math.max(0, extraDelay)
    const source = playCtx.createBufferSource()
    source.buffer = buffer
    const voiceGain = playCtx.createGain()
    voiceGain.gain.setValueAtTime(0.95, startAt)
    source.connect(voiceGain)
    voiceGain.connect(getVoiceOutputNode(playCtx))
    const entry = { source, gain: voiceGain, endsAt: startAt + buffer.duration }
    activeCardVoice = entry
    pendingCardVoiceReservedUntil = entry.endsAt
    source.onended = () => {
      if (activeCardVoice === entry) activeCardVoice = null
    }
    source.start(startAt)
  }

  const cached = cardVoiceBufferCache.get(clipKey)
  if (cached) {
    if (ctx.state === 'suspended') {
      pendingCardVoiceReservedUntil = ctx.currentTime + cached.duration + 0.1
      void ctx.resume().then(() => startPlayback(cached, 0.01)).catch(() => {})
    } else {
      startPlayback(cached, delaySeconds)
    }
    return true
  }

  const isBombVoice = clipKey.startsWith('bomb_')
  pendingCardVoiceReservedUntil = ctx.currentTime + (isBombVoice ? 1.82 : 0.92)
  void loadCardVoiceBuffer(clipKey).then((buffer) => {
    if (!buffer) {
      if (gen === cardVoiceGeneration) pendingCardVoiceReservedUntil = 0
      return
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().then(() => startPlayback(buffer, 0)).catch(() => {})
    } else {
      startPlayback(buffer, 0)
    }
  })
  return true
}

function startYourTurnVoice(ctx: AudioContext, buffer: AudioBuffer, delaySeconds = 0): void {
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const voiceGain = ctx.createGain()
  voiceGain.gain.setValueAtTime(0.92, ctx.currentTime + delaySeconds)
  source.connect(voiceGain)
  voiceGain.connect(getVoiceOutputNode(ctx))
  source.start(ctx.currentTime + delaySeconds)
}

/** Crisp cue chime + spoken "It's your turn!" voice when it becomes the player's turn. */
export function playYourTurnSound(delaySeconds = 0): void {
  if (muted || volumePercent <= 0) return
  const ctx = getAudioContext()
  if (!ctx) return

  const trigger = (extraDelay = 0) => {
    if (muted || volumePercent <= 0) return
    const d = delaySeconds + extraDelay
    playTone('sine', 523.25, 523.25, 0.11, 0.045, d)
    playTone('sine', 659.25, 659.25, 0.15, 0.055, d + 0.075)
    const activeEnd = Math.max(activeCardVoice?.endsAt ?? 0, pendingCardVoiceReservedUntil)
    const afterCardVoiceDelay = activeEnd > ctx.currentTime ? (activeEnd - ctx.currentTime + 0.06) : 0
    const voiceDelay = Math.max(d + 0.06, afterCardVoiceDelay)
    if (yourTurnVoiceBuffer) {
      startYourTurnVoice(ctx, yourTurnVoiceBuffer, voiceDelay)
      return
    }
    void preloadYourTurnVoice().then((buffer) => {
      if (!buffer || muted || volumePercent <= 0) return
      const freshCtx = getAudioContext()
      if (!freshCtx) return
      const freshEnd = Math.max(activeCardVoice?.endsAt ?? 0, pendingCardVoiceReservedUntil)
      const waitMore = freshEnd > freshCtx.currentTime ? (freshEnd - freshCtx.currentTime + 0.05) : 0
      startYourTurnVoice(freshCtx, buffer, waitMore)
    })
  }

  if (ctx.state === 'suspended') {
    void ctx.resume().then(() => trigger(0)).catch(() => {})
    return
  }
  trigger(0)
}

/** Subtle soft cue when the active turn shifts to another player. */
export function playOpponentTurnSound(delaySeconds = 0): void {
  playTone('sine', 392, 440, 0.065, 0.032, delaySeconds)
}

/** Countdown warning tick during the last seconds of a turn (3, 2, 1). */
export function playTurnWarningSound(secondsLeft: number, isMyTurn: boolean): void {
  if (isMyTurn) {
    if (secondsLeft <= 1) {
      playTone('triangle', 1174.66, 1174.66, 0.075, 0.11, 0)
      playTone('triangle', 1174.66, 1174.66, 0.085, 0.11, 0.11)
      return
    }
    const freq = secondsLeft === 2 ? 987.77 : 880
    playTone('triangle', freq, freq, 0.08, 0.085)
    return
  }

  const softFreq = secondsLeft <= 1 ? 783.99 : secondsLeft === 2 ? 659.25 : 587.33
  playTone('sine', softFreq, softFreq, 0.055, 0.032)
}

/** Alert sound when a player's turn timer expires. */
export function playTurnTimeoutSound(): void {
  playTone('triangle', 440, 349.23, 0.12, 0.08, 0)
  playTone('triangle', 329.63, 246.94, 0.18, 0.085, 0.11)
}

function playFilteredHorn(
  startFreq: number,
  endFreq: number,
  duration: number,
  gainPeak: number,
  delay = 0,
  cutoffHz = 1350
): void {
  if (muted || volumePercent <= 0) return
  const ctx = getAudioContext()
  if (!ctx) return

  const start = ctx.currentTime + delay
  const oscSaw = ctx.createOscillator()
  const oscTri = ctx.createOscillator()
  oscSaw.type = 'sawtooth'
  oscTri.type = 'triangle'
  oscSaw.frequency.setValueAtTime(startFreq, start)
  oscTri.frequency.setValueAtTime(startFreq * 0.5, start)
  if (endFreq !== startFreq) {
    oscSaw.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), start + duration)
    oscTri.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq * 0.5), start + duration)
  }

  const filter = ctx.createBiquadFilter()
  filter.type = 'lowpass'
  filter.frequency.setValueAtTime(cutoffHz, start)
  filter.frequency.exponentialRampToValueAtTime(Math.max(260, cutoffHz * 0.55), start + duration)
  filter.Q.setValueAtTime(1.4, start)

  const gain = ctx.createGain()
  gain.gain.setValueAtTime(0.0001, start)
  gain.gain.linearRampToValueAtTime(Math.max(0.0002, gainPeak), start + 0.022)
  gain.gain.setValueAtTime(Math.max(0.0002, gainPeak * 0.86), start + Math.max(0.03, duration * 0.65))
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration)

  const triGain = ctx.createGain()
  triGain.gain.setValueAtTime(0.6, start)

  oscSaw.connect(filter)
  oscTri.connect(triGain)
  triGain.connect(filter)
  filter.connect(gain)
  gain.connect(getOutputNode(ctx))

  oscSaw.start(start)
  oscTri.start(start)
  oscSaw.stop(start + duration + 0.02)
  oscTri.stop(start + duration + 0.02)
}

/** Full-screen bomb drop whistle + cinematic explosion boom & crackling debris. */
export function playBombExplosionSound(): void {
  if (muted || volumePercent <= 0) return
  // Incoming bomb whistle + fuse sizzle (0.00s - 0.36s)
  playTone('sine', 1120, 245, 0.36, 0.085, 0)
  playNoiseBurst(0.32, 3400, 3.2, 0.045, 0.02)

  // Detonation impact at 0.36s: sub-bass shockwave + mid crunch + broadband blast roar
  const boomAt = 0.36
  playTone('sine', 148, 28, 0.95, 0.34, boomAt)
  playTone('triangle', 210, 38, 0.68, 0.24, boomAt)
  playTone('sawtooth', 120, 34, 0.45, 0.14, boomAt + 0.015)
  playNoiseBurst(0.22, 1150, 0.7, 0.34, boomAt)
  playNoiseBurst(0.75, 340, 0.65, 0.28, boomAt + 0.03)
  playNoiseBurst(1.05, 165, 0.8, 0.22, boomAt + 0.1)

  // Falling shrapnel / ember crackles
  const crackleTimes = [0.62, 0.74, 0.89, 1.04, 1.22]
  crackleTimes.forEach((offset, idx) => {
    playNoiseBurst(0.08, 2100 + (idx % 3) * 520, 2.4, 0.075, offset)
  })
}

/** Dramatic game-over defeat horn & timpani sting when the round ends with a loser. */
export function playRoundLoseSound(delaySeconds = 0): void {
  // Opening low timpani hit
  playTone('sine', 124, 49, 0.4, 0.22, delaySeconds)
  playNoiseBurst(0.095, 420, 1.4, 0.11, delaySeconds)

  // Descending "wah-wah-wah-waaaah" muted brass cadence
  playFilteredHorn(392.0, 382.0, 0.23, 0.14, delaySeconds + 0.04, 1450)      // G4
  playFilteredHorn(369.99, 359.0, 0.23, 0.14, delaySeconds + 0.27, 1360)     // F#4
  playFilteredHorn(349.23, 338.0, 0.25, 0.145, delaySeconds + 0.50, 1280)    // F4
  playFilteredHorn(329.63, 233.08, 0.82, 0.17, delaySeconds + 0.76, 1120)    // E4 sliding down to Bb3
  playTone('triangle', 164.81, 116.54, 0.86, 0.15, delaySeconds + 0.76)      // Low harmony tail
}

/** Celebratory round-finale fanfare for winners, or defeat horn cadence for the loser. */
export function playRoundCompleteSound(won: boolean, delaySeconds = 0): void {
  if (won) {
    // Festive casino finale fanfare + warm major chord sustain (distinct from turn/card cues)
    playTone('sine', 130.81, 130.81, 0.24, 0.11, delaySeconds)               // C3 bass anchor
    playFilteredHorn(523.25, 523.25, 0.15, 0.085, delaySeconds, 1900)        // C5
    playFilteredHorn(659.25, 659.25, 0.15, 0.085, delaySeconds + 0.12, 2000) // E5
    playFilteredHorn(783.99, 783.99, 0.16, 0.09, delaySeconds + 0.24, 2100)  // G5
    playFilteredHorn(1046.5, 1046.5, 0.68, 0.11, delaySeconds + 0.38, 2400)  // C6 finale

    // Warm sustaining major chord + bell shimmer at peak
    playTone('triangle', 261.63, 261.63, 0.72, 0.09, delaySeconds + 0.38)    // C4
    playTone('triangle', 523.25, 523.25, 0.68, 0.075, delaySeconds + 0.38)   // C5
    playTone('sine', 659.25, 659.25, 0.68, 0.07, delaySeconds + 0.4)         // E5
    playTone('sine', 783.99, 783.99, 0.68, 0.07, delaySeconds + 0.42)        // G5
    playTone('sine', 1567.98, 1567.98, 0.48, 0.04, delaySeconds + 0.42)      // G6 sparkle
    playNoiseBurst(0.24, 4200, 2.2, 0.04, delaySeconds + 0.38)               // Cymbal shimmer
    return
  }
  playRoundLoseSound(delaySeconds)
}

/** Royal card-clash swoosh + ascending golden harp/brass chime when Warisan is won or transferred. */
export function playWarisanWinSound(wonBySubmission = true, isSelfWinner = false): void {
  if (muted || volumePercent <= 0) return
  if (!wonBySubmission) {
    // Gentle double bell when warisan passes without submissions
    playTone('triangle', 440, 440, 0.16, 0.065, 0)
    playTone('sine', 659.25, 659.25, 0.28, 0.075, 0.1)
    return
  }

  // Card clash snap + royal D-major ascending chime (D5 -> F#5 -> A5 -> D6)
  playNoiseBurst(0.08, 1750, 1.8, 0.14, 0)
  playTone('triangle', 146.83, 146.83, 0.35, 0.1, 0.04)                   // D3 anchor
  playFilteredHorn(587.33, 587.33, 0.14, 0.08, 0.05, 1950)                // D5
  playFilteredHorn(739.99, 739.99, 0.14, 0.085, 0.14, 2100)               // F#5
  playFilteredHorn(880.0, 880.0, 0.16, 0.09, 0.23, 2250)                  // A5
  playFilteredHorn(1174.66, 1174.66, 0.46, isSelfWinner ? 0.11 : 0.085, 0.33, 2500) // D6 crown
  playTone('sine', 1760.0, 1760.0, 0.36, isSelfWinner ? 0.05 : 0.035, 0.36)         // A6 sparkle
}

/** Crisp, subtle wooden-glass pop chime when a live chat message arrives. */
export function playChatMessageSound(isSelf = false): void {
  if (muted || volumePercent <= 0) return
  if (isSelf) {
    playTone('triangle', 520, 680, 0.065, 0.045, 0)
    return
  }
  playTone('triangle', 587.33, 783.99, 0.08, 0.06, 0)
  playTone('sine', 987.77, 987.77, 0.11, 0.045, 0.055)
}

const MAX_SOUNDBOARD_PLAYBACK_SECONDS = 10
const decodedClipCache = new Map<string, AudioBuffer>()
const decodingClipPromises = new Map<string, Promise<AudioBuffer | null>>()
const activeSoundboardStops = new Map<string, () => void>()
const soundboardChannelSeq = new Map<string, number>()

async function decodeSoundboardBuffer(ctx: AudioContext, audioUrl: string): Promise<AudioBuffer | null> {
  const cached = decodedClipCache.get(audioUrl)
  if (cached) return cached

  const pending = decodingClipPromises.get(audioUrl)
  if (pending) return pending

  let promise: Promise<AudioBuffer | null> | null = null
  promise = (async () => {
    try {
      const raw = await fetchCachedArrayBuffer(audioUrl)
      if (!raw) return null
      const decoded = await ctx.decodeAudioData(raw.slice(0))
      decodedClipCache.set(audioUrl, decoded)
      return decoded
    } finally {
      if (decodingClipPromises.get(audioUrl) === promise) {
        decodingClipPromises.delete(audioUrl)
      }
    }
  })()

  decodingClipPromises.set(audioUrl, promise)
  return promise
}

export function getSoundboardActiveChannelKeys(): string[] {
  return [...activeSoundboardStops.keys()]
}

function stopSoundboardChannelOnly(channelKey: string): void {
  const stop = activeSoundboardStops.get(channelKey)
  if (!stop) return
  activeSoundboardStops.delete(channelKey)
  stop()
}

export function stopActiveSoundboardClip(channelKey?: string): void {
  if (channelKey) {
    const prefix = `${channelKey}:`
    const matchedKeys = new Set<string>([channelKey])
    for (const key of soundboardChannelSeq.keys()) {
      if (key.startsWith(prefix)) matchedKeys.add(key)
    }
    for (const key of activeSoundboardStops.keys()) {
      if (key.startsWith(prefix)) matchedKeys.add(key)
    }
    for (const key of matchedKeys) {
      soundboardChannelSeq.set(key, (soundboardChannelSeq.get(key) ?? 0) + 1)
      stopSoundboardChannelOnly(key)
    }
    return
  }

  for (const key of soundboardChannelSeq.keys()) {
    soundboardChannelSeq.set(key, (soundboardChannelSeq.get(key) ?? 0) + 1)
  }
  const stops = [...activeSoundboardStops.values()]
  activeSoundboardStops.clear()
  for (const stop of stops) stop()
}

export async function playSoundboardClip(
  clipId: string,
  audioUrl?: string,
  fallbackVolumePercent = 100,
  channelKey = '__preview__'
): Promise<void> {
  const playSeq = (soundboardChannelSeq.get(channelKey) ?? 0) + 1
  soundboardChannelSeq.set(channelKey, playSeq)
  stopSoundboardChannelOnly(channelKey)
  if (muted || volumePercent <= 0) return
  const clipPercent = getClipVolume(clipId, fallbackVolumePercent)
  const clipScale = perceptualClipGain(clipPercent)
  if (clipScale <= 0) return
  if (!audioUrl) return
  const ctx = getAudioContext()
  if (!ctx) return

  try {
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume()
      } catch {
        /* ignore resume error; playback/fallback handles below */
      }
      if (soundboardChannelSeq.get(channelKey) !== playSeq) return
    }

    const buffer = await decodeSoundboardBuffer(ctx, audioUrl)
    if (soundboardChannelSeq.get(channelKey) !== playSeq) return
    if (!buffer) {
      throw new Error('Soundboard buffer unavailable')
    }
    stopSoundboardChannelOnly(channelKey)

    const source = ctx.createBufferSource()
    source.buffer = buffer
    const clipGain = ctx.createGain()
    clipGain.gain.setValueAtTime(clipScale, ctx.currentTime)
    let activeSet = activeClipGains.get(clipId)
    if (!activeSet) {
      activeSet = new Set<GainNode>()
      activeClipGains.set(clipId, activeSet)
    }
    activeSet.add(clipGain)

    let cleanedUp = false
    const cleanup = () => {
      if (cleanedUp) return
      cleanedUp = true
      activeClipGains.get(clipId)?.delete(clipGain)
      try { source.stop() } catch { /* already ended */ }
      try { source.disconnect() } catch { /* ignore */ }
      try { clipGain.disconnect() } catch { /* ignore */ }
      if (activeSoundboardStops.get(channelKey) === cleanup) {
        activeSoundboardStops.delete(channelKey)
      }
    }
    activeSoundboardStops.set(channelKey, cleanup)
    source.onended = cleanup
    source.connect(clipGain)
    clipGain.connect(getMediaOutputNode(ctx))
    source.start(0, 0, Math.min(MAX_SOUNDBOARD_PLAYBACK_SECONDS, buffer.duration))
  } catch {
    if (soundboardChannelSeq.get(channelKey) !== playSeq) return
    stopSoundboardChannelOnly(channelKey)
    const fallbackSrc = getPreloadedAssetObjectUrl(audioUrl) ?? audioUrl
    const audio = new Audio(fallbackSrc)
    audio.volume = Math.min(1, currentMediaGainValue() * clipScale)
    let timerId: number | null = null
    const cleanup = () => {
      if (timerId !== null) window.clearTimeout(timerId)
      audio.pause()
      audio.currentTime = 0
      if (activeSoundboardStops.get(channelKey) === cleanup) {
        activeSoundboardStops.delete(channelKey)
      }
    }
    activeSoundboardStops.set(channelKey, cleanup)
    audio.onended = cleanup
    void audio.play().catch(cleanup)
    timerId = window.setTimeout(cleanup, MAX_SOUNDBOARD_PLAYBACK_SECONDS * 1000)
  }
}

export async function decodeAudioFile(file: File): Promise<{ buffer: AudioBuffer; peaks: number[]; duration: number }> {
  const bytes = await file.arrayBuffer()
  const ctx = getAudioContext()
  if (!ctx) throw new Error('Browser tidak mendukung pemrosesan audio')
  const buffer = await ctx.decodeAudioData(bytes.slice(0))
  const channel = buffer.getChannelData(0)
  const barCount = 56
  const blockSize = Math.max(1, Math.floor(channel.length / barCount))
  const peaks: number[] = []
  let maxPeak = 0
  for (let i = 0; i < barCount; i += 1) {
    const start = i * blockSize
    const end = Math.min(channel.length, start + blockSize)
    let peak = 0
    for (let j = start; j < end; j += 1) {
      const abs = Math.abs(channel[j])
      if (abs > peak) peak = abs
    }
    peaks.push(peak)
    if (peak > maxPeak) maxPeak = peak
  }
  const normalized = maxPeak > 0 ? peaks.map((p) => Math.max(0.12, p / maxPeak)) : peaks.map(() => 0.15)
  return { buffer, peaks: normalized, duration: buffer.duration }
}

export function playAudioSlice(
  buffer: AudioBuffer,
  startSeconds: number,
  endSeconds: number,
  onEnded?: () => void,
  clipVolumePercent = 100
): () => void {
  const ctx = getAudioContext()
  if (!ctx) {
    onEnded?.()
    return () => {}
  }
  const offset = Math.max(0, Math.min(buffer.duration, startSeconds))
  const duration = Math.max(0.05, Math.min(MAX_SOUNDBOARD_PLAYBACK_SECONDS, endSeconds - offset))
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const clipGain = ctx.createGain()
  clipGain.gain.setValueAtTime(perceptualClipGain(clipVolumePercent), ctx.currentTime)
  source.connect(clipGain)
  clipGain.connect(getMediaOutputNode(ctx))
  let stopped = false
  source.onended = () => {
    if (!stopped) onEnded?.()
  }
  source.start(0, offset, duration)
  return () => {
    if (stopped) return
    stopped = true
    try { source.stop() } catch { /* already stopped */ }
  }
}

export function encodePcmWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const dataBytes = samples.length * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i))
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM header length
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // ByteRate
  view.setUint16(32, 2, true) // BlockAlign
  view.setUint16(34, 16, true) // BitsPerSample
  writeStr(36, 'data')
  view.setUint32(40, dataBytes, true)

  let offset = 44
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
    offset += 2
  }
  return new Uint8Array(buffer)
}

export function encodeTrimmedWav(
  buffer: AudioBuffer,
  startSeconds: number,
  endSeconds: number
): { bytes: Uint8Array; durationSeconds: number; mimeType: 'audio/wav' } {
  const sourceRate = buffer.sampleRate
  const startFrame = Math.max(0, Math.floor(startSeconds * sourceRate))
  const rawEndFrame = Math.min(buffer.length, Math.floor(endSeconds * sourceRate))
  const maxFrames = Math.floor(MAX_SOUNDBOARD_PLAYBACK_SECONDS * sourceRate)
  const frameCount = Math.max(1, Math.min(maxFrames, rawEndFrame - startFrame))

  const step = sourceRate > 48000 ? 2 : 1
  const targetRate = Math.round(sourceRate / step)
  const outLength = Math.max(1, Math.floor(frameCount / step))
  const mono = new Float32Array(outLength)
  const channelCount = buffer.numberOfChannels

  for (let i = 0; i < outLength; i += 1) {
    const frameIndex = startFrame + i * step
    let sum = 0
    for (let ch = 0; ch < channelCount; ch += 1) {
      sum += buffer.getChannelData(ch)[frameIndex] ?? 0
    }
    mono[i] = sum / channelCount
  }

  return {
    bytes: encodePcmWav(mono, targetRate),
    durationSeconds: Number((outLength / targetRate).toFixed(2)),
    mimeType: 'audio/wav'
  }
}
