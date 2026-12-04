const MUTE_STORAGE_KEY = 'pokeran:soundMuted'
const VOLUME_STORAGE_KEY = 'pokeran:soundVolume'
const CLIP_VOLUMES_STORAGE_KEY = 'pokeran:clipVolumes'
const MUTED_SOUNDBOARD_PLAYERS_STORAGE_KEY = 'pokeran:mutedSoundboardPlayers'
const BGM_ENABLED_STORAGE_KEY = 'pokeran:bgmEnabled'
const BGM_VOLUME_STORAGE_KEY = 'pokeran:bgmVolume'

let audioContext: AudioContext | null = null
let masterGainNode: GainNode | null = null
let mediaGainNode: GainNode | null = null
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

function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer
  const length = Math.floor(ctx.sampleRate * 0.25)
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
  if (!ctx || typeof fetch === 'undefined') return Promise.resolve(null)
  yourTurnVoiceLoadPromise = fetch('/audio/your-turn.m4a')
    .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('Audio fetch failed'))))
    .then((raw) => ctx.decodeAudioData(raw.slice(0)))
    .then((decoded) => {
      yourTurnVoiceBuffer = decoded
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
  if (!ctx || typeof fetch === 'undefined') return Promise.resolve(null)
  pokerFireLoadPromise = fetch('/effects/poker-fire-audio.mp4')
    .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('Audio fetch failed'))))
    .then((raw) => ctx.decodeAudioData(raw.slice(0)))
    .then((decoded) => {
      pokerFireBuffer = decoded
      return decoded
    })
    .catch(() => null)
    .finally(() => {
      pokerFireLoadPromise = null
    })
  return pokerFireLoadPromise
}

function getBacksoundAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null
  if (!bgmAudio) {
    bgmAudio = new Audio('/audio/pokerun.mp3')
    bgmAudio.loop = true
    bgmAudio.preload = 'auto'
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

/** Rapid riffle flutter while cards are being shuffled before dealing. */
export function playShuffleRiffleSound(): void {
  const riffleCount = 9
  for (let index = 0; index < riffleCount; index += 1) {
    const delay = index * 0.058
    const freq = 1650 + (index % 4) * 260
    playNoiseBurst(0.036, freq, 2.4, 0.095, delay)
    playTone('triangle', 220 + (index % 3) * 35, 130, 0.032, 0.025, delay)
  }
}

/** Crisp card flick sound when dealing a card onto the hand. */
export function playDealSound(pitchOffset = 0): void {
  const centerFreq = 1900 + (pitchOffset % 5) * 140
  playNoiseBurst(0.055, centerFreq, 2.2, 0.14)
  playTone('triangle', 320 + (pitchOffset % 4) * 25, 160, 0.04, 0.03)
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

function startYourTurnVoice(ctx: AudioContext, buffer: AudioBuffer, delaySeconds = 0): void {
  const source = ctx.createBufferSource()
  source.buffer = buffer
  const voiceGain = ctx.createGain()
  voiceGain.gain.setValueAtTime(0.75, ctx.currentTime + delaySeconds)
  source.connect(voiceGain)
  voiceGain.connect(getOutputNode(ctx))
  source.start(ctx.currentTime + delaySeconds)
}

/** Crisp cue chime + spoken "It's your turn!" voice when it becomes the player's turn. */
export function playYourTurnSound(delaySeconds = 0): void {
  if (muted || volumePercent <= 0) return
  playTone('sine', 523.25, 523.25, 0.11, 0.045, delaySeconds)
  playTone('sine', 659.25, 659.25, 0.15, 0.055, delaySeconds + 0.075)

  const ctx = getAudioContext()
  if (!ctx) return
  if (yourTurnVoiceBuffer) {
    startYourTurnVoice(ctx, yourTurnVoiceBuffer, delaySeconds + 0.06)
    return
  }
  void preloadYourTurnVoice().then((buffer) => {
    if (!buffer || muted || volumePercent <= 0) return
    const freshCtx = getAudioContext()
    if (!freshCtx) return
    startYourTurnVoice(freshCtx, buffer, 0)
  })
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

/** Distinct descending "lose" cadence when a round ends with a loser. */
export function playRoundLoseSound(delaySeconds = 0): void {
  playTone('triangle', 349.23, 349.23, 0.16, 0.095, delaySeconds)
  playTone('triangle', 329.63, 329.63, 0.16, 0.095, delaySeconds + 0.14)
  playTone('triangle', 311.13, 311.13, 0.18, 0.095, delaySeconds + 0.28)
  playTone('triangle', 293.66, 220, 0.42, 0.105, delaySeconds + 0.44)
}

/** Chord or lose cadence when a round ends. */
export function playRoundCompleteSound(won: boolean, delaySeconds = 0): void {
  if (won) {
    playTone('triangle', 523.25, 523.25, 0.18, 0.08, delaySeconds)
    playTone('triangle', 659.25, 659.25, 0.18, 0.08, delaySeconds + 0.09)
    playTone('triangle', 783.99, 783.99, 0.28, 0.09, delaySeconds + 0.18)
    return
  }
  playRoundLoseSound(delaySeconds)
}

const decodedClipCache = new Map<string, AudioBuffer>()

export async function playSoundboardClip(clipId: string, audioUrl?: string, fallbackVolumePercent = 100): Promise<void> {
  if (muted || volumePercent <= 0) return
  const clipPercent = getClipVolume(clipId, fallbackVolumePercent)
  const clipScale = perceptualClipGain(clipPercent)
  if (clipScale <= 0) return
  if (!audioUrl) return
  const ctx = getAudioContext()
  if (!ctx) return

  try {
    let buffer = decodedClipCache.get(audioUrl)
    if (!buffer) {
      const response = await fetch(audioUrl)
      if (!response.ok) return
      const raw = await response.arrayBuffer()
      buffer = await ctx.decodeAudioData(raw.slice(0))
      decodedClipCache.set(audioUrl, buffer)
    }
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
    source.onended = () => {
      activeClipGains.get(clipId)?.delete(clipGain)
    }
    source.connect(clipGain)
    clipGain.connect(getMediaOutputNode(ctx))
    source.start(0, 0, Math.min(5, buffer.duration))
  } catch {
    const audio = new Audio(audioUrl)
    audio.volume = Math.min(1, currentMediaGainValue() * clipScale)
    void audio.play().catch(() => {})
    window.setTimeout(() => audio.pause(), 5000)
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
  const duration = Math.max(0.05, Math.min(5, endSeconds - offset))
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
  const maxFrames = Math.floor(5 * sourceRate)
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
