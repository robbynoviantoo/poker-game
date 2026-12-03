const MUTE_STORAGE_KEY = 'pokeran:soundMuted'
const VOLUME_STORAGE_KEY = 'pokeran:soundVolume'
const CLIP_VOLUMES_STORAGE_KEY = 'pokeran:clipVolumes'
const HIDDEN_PRESETS_STORAGE_KEY = 'pokeran:hiddenPresets'

let audioContext: AudioContext | null = null
let masterGainNode: GainNode | null = null
let compressorNode: DynamicsCompressorNode | null = null
let noiseBuffer: AudioBuffer | null = null
let muted = (() => {
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
})()
let volumePercent = (() => {
  try {
    const raw = Number(window.localStorage.getItem(VOLUME_STORAGE_KEY))
    return Number.isFinite(raw) ? Math.min(150, Math.max(0, raw)) : 100
  } catch {
    return 100
  }
})()

function currentGainValue(): number {
  if (muted || volumePercent <= 0) return 0
  return (volumePercent / 100) * 2.8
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
  }
  if (audioContext.state === 'suspended') void audioContext.resume().catch(() => {})
  return audioContext
}

function getOutputNode(ctx: AudioContext): AudioNode {
  return masterGainNode ?? ctx.destination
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

let hiddenPresetIds: Set<string> = (() => {
  try {
    const raw = window.localStorage.getItem(HIDDEN_PRESETS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) as unknown : []
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [])
  } catch {
    return new Set<string>()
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
  return clamped
}

export function getHiddenPresetIds(): string[] {
  return [...hiddenPresetIds]
}

export function hidePresetSoundboard(clipId: string): string[] {
  hiddenPresetIds.add(clipId)
  try {
    window.localStorage.setItem(HIDDEN_PRESETS_STORAGE_KEY, JSON.stringify([...hiddenPresetIds]))
  } catch {
    // ignore storage errors
  }
  return [...hiddenPresetIds]
}

export function restorePresetSoundboards(): string[] {
  hiddenPresetIds.clear()
  try {
    window.localStorage.removeItem(HIDDEN_PRESETS_STORAGE_KEY)
  } catch {
    // ignore storage errors
  }
  return []
}

let pokerFireBuffer: AudioBuffer | null = null
let pokerFireLoadPromise: Promise<AudioBuffer | null> | null = null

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

export function unlockAudio(): void {
  if (muted) return
  getAudioContext()
  void preloadPokerFireSfx()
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

/** Gentle two-note chime when it becomes the player's turn. */
export function playYourTurnSound(delaySeconds = 0): void {
  playTone('sine', 523.25, 523.25, 0.13, 0.07, delaySeconds)
  playTone('sine', 659.25, 659.25, 0.18, 0.08, delaySeconds + 0.085)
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

export const PRESET_SOUNDBOARDS = [
  { id: 'preset:laugh', name: 'Ngakak' },
  { id: 'preset:shock', name: 'Kaget!' },
  { id: 'preset:clap', name: 'Tepuk Tangan' },
  { id: 'preset:horn', name: 'Gas!' }
] as const

const decodedClipCache = new Map<string, AudioBuffer>()

function playPresetSoundboard(clipId: string, gainScale = 1): void {
  switch (clipId) {
    case 'preset:laugh':
      for (let i = 0; i < 5; i += 1) {
        playTone('triangle', 460 + (i % 2) * 80, 340, 0.09, 0.11, i * 0.11, gainScale)
      }
      break
    case 'preset:shock':
      playTone('sawtooth', 587.33, 554.37, 0.35, 0.09, 0, gainScale)
      playTone('sawtooth', 415.3, 392, 0.35, 0.08, 0, gainScale)
      break
    case 'preset:clap':
      for (let i = 0; i < 6; i += 1) {
        playNoiseBurst(0.06, 1750 + (i % 3) * 260, 1.4, 0.22, i * 0.085, gainScale)
      }
      break
    case 'preset:horn':
      playTone('sawtooth', 392, 392, 0.14, 0.1, 0, gainScale)
      playTone('sawtooth', 523.25, 523.25, 0.34, 0.12, 0.14, gainScale)
      break
  }
}

export async function playSoundboardClip(clipId: string, audioUrl?: string, fallbackVolumePercent = 100): Promise<void> {
  if (muted || volumePercent <= 0) return
  const clipScale = getClipVolume(clipId, fallbackVolumePercent) / 100
  if (clipScale <= 0) return
  if (clipId.startsWith('preset:')) {
    playPresetSoundboard(clipId, clipScale)
    return
  }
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
    source.connect(clipGain)
    clipGain.connect(getOutputNode(ctx))
    source.start(0, 0, Math.min(5, buffer.duration))
  } catch {
    const audio = new Audio(audioUrl)
    audio.volume = Math.min(1, (volumePercent / 100) * clipScale)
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
  clipGain.gain.setValueAtTime(Math.min(1.5, Math.max(0, clipVolumePercent / 100)), ctx.currentTime)
  source.connect(clipGain)
  clipGain.connect(getOutputNode(ctx))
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
