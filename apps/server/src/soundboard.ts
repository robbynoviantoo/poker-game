import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { Database } from 'bun:sqlite'

export const MAX_SOUNDBOARD_DURATION_SECONDS = 10
export const MAX_SOUNDBOARD_BYTES = 2 * 1024 * 1024 // 2 MB per 10s clip
export const MAX_SOUNDBOARD_CLIPS = 30

export interface SoundboardClipMeta {
  id: string
  name: string
  mimeType: string
  durationSeconds: number
  volumePercent: number
  createdAt: number
}

export interface SoundboardClipRecord extends SoundboardClipMeta {
  data: Uint8Array
}

function clampVolumePercent(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 100
  return Math.min(150, Math.max(0, Math.round(raw)))
}

export class SoundboardStore {
  private readonly database: Database

  constructor(path = process.env.POKERAN_DB ?? 'data/pokeran.sqlite') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.database = new Database(path)
    this.database.run('PRAGMA journal_mode = WAL')
    this.database.run(`
      CREATE TABLE IF NOT EXISTS soundboard_clips (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        duration_seconds REAL NOT NULL,
        volume_percent INTEGER NOT NULL DEFAULT 100,
        data BLOB NOT NULL,
        created_at INTEGER NOT NULL
      )
    `)
    const columns = this.database.query('PRAGMA table_info(soundboard_clips)').all() as Array<{ name: string }>
    if (!columns.some((col) => col.name === 'volume_percent')) {
      this.database.run('ALTER TABLE soundboard_clips ADD COLUMN volume_percent INTEGER NOT NULL DEFAULT 100')
    }
  }

  list(): SoundboardClipMeta[] {
    return this.database.query(`
      SELECT id, name, mime_type AS mimeType, duration_seconds AS durationSeconds, volume_percent AS volumePercent, created_at AS createdAt
      FROM soundboard_clips
      ORDER BY created_at DESC
    `).all() as SoundboardClipMeta[]
  }

  get(id: string): SoundboardClipRecord | null {
    const row = this.database.query(`
      SELECT id, name, mime_type AS mimeType, duration_seconds AS durationSeconds, volume_percent AS volumePercent, data, created_at AS createdAt
      FROM soundboard_clips
      WHERE id = ?
    `).get(id) as SoundboardClipRecord | null
    return row ?? null
  }

  add(input: { name: string; mimeType: string; durationSeconds: number; volumePercent?: number; data: Uint8Array }): SoundboardClipMeta {
    const cleanName = input.name.trim().slice(0, 32)
    if (!cleanName) throw new Error('Nama soundboard wajib diisi')
    if (!input.mimeType.startsWith('audio/')) throw new Error('File harus berupa audio')
    if (!Number.isFinite(input.durationSeconds) || input.durationSeconds <= 0 || input.durationSeconds > MAX_SOUNDBOARD_DURATION_SECONDS) {
      throw new Error(`Durasi audio maksimal ${MAX_SOUNDBOARD_DURATION_SECONDS} detik`)
    }
    if (input.data.byteLength === 0 || input.data.byteLength > MAX_SOUNDBOARD_BYTES) {
      throw new Error('Ukuran audio maksimal 2 MB')
    }
    const existingCount = (this.database.query('SELECT COUNT(*) AS total FROM soundboard_clips').get() as { total: number }).total
    if (existingCount >= MAX_SOUNDBOARD_CLIPS) {
      throw new Error(`Maksimal ${MAX_SOUNDBOARD_CLIPS} soundboard tersimpan. Hapus beberapa terlebih dahulu.`)
    }

    const clip: SoundboardClipMeta = {
      id: crypto.randomUUID(),
      name: cleanName,
      mimeType: input.mimeType,
      durationSeconds: Number(input.durationSeconds.toFixed(2)),
      volumePercent: clampVolumePercent(input.volumePercent),
      createdAt: Date.now()
    }
    this.database.prepare(`
      INSERT INTO soundboard_clips (id, name, mime_type, duration_seconds, volume_percent, data, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(clip.id, clip.name, clip.mimeType, clip.durationSeconds, clip.volumePercent, input.data, clip.createdAt)
    return clip
  }

  updateVolume(id: string, rawVolumePercent: number): SoundboardClipMeta | null {
    const volumePercent = clampVolumePercent(rawVolumePercent)
    const result = this.database.prepare('UPDATE soundboard_clips SET volume_percent = ? WHERE id = ?').run(volumePercent, id)
    if (result.changes === 0) return null
    const updated = this.database.query(`
      SELECT id, name, mime_type AS mimeType, duration_seconds AS durationSeconds, volume_percent AS volumePercent, created_at AS createdAt
      FROM soundboard_clips
      WHERE id = ?
    `).get(id) as SoundboardClipMeta | null
    return updated ?? null
  }

  remove(id: string): boolean {
    const result = this.database.prepare('DELETE FROM soundboard_clips WHERE id = ?').run(id)
    return result.changes > 0
  }
}
