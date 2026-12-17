import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { Database } from 'bun:sqlite'
import type { RoundSnapshot } from '@pokeran/game'

export interface LeaderboardEntry {
  playerId: string
  displayName: string
  rounds: number
  wins: number
  losses: number
}

export class LeaderboardStore {
  private readonly database: Database

  constructor(path = process.env.POKERAN_DB ?? 'data/pokeran.sqlite') {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.database = new Database(path)
    this.database.run('PRAGMA journal_mode = WAL')
    this.database.run(`
      CREATE TABLE IF NOT EXISTS room_players (
        room_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        PRIMARY KEY (room_id, player_id)
      )
    `)
    this.database.run(`
      CREATE TABLE IF NOT EXISTS round_results (
        room_id TEXT NOT NULL,
        player_id TEXT NOT NULL,
        display_name TEXT NOT NULL,
        round_number INTEGER NOT NULL,
        placement INTEGER NOT NULL,
        result_reason TEXT NOT NULL,
        points INTEGER NOT NULL,
        recorded_at INTEGER NOT NULL,
        PRIMARY KEY (room_id, player_id, round_number)
      )
    `)
  }

  registerPlayers(roomId: string, players: Array<{ playerId: string; displayName: string }>): void {
    const insert = this.database.prepare(`
      INSERT INTO room_players (room_id, player_id, display_name)
      VALUES (?, ?, ?)
      ON CONFLICT(room_id, player_id) DO UPDATE SET display_name = excluded.display_name
    `)
    const transaction = this.database.transaction(() => {
      for (const player of players) insert.run(roomId, player.playerId, player.displayName)
    })
    transaction()
  }

  renamePlayer(roomId: string, playerId: string, displayName: string): void {
    const updateRoster = this.database.prepare(`
      INSERT INTO room_players (room_id, player_id, display_name)
      VALUES (?, ?, ?)
      ON CONFLICT(room_id, player_id) DO UPDATE SET display_name = excluded.display_name
    `)
    const updateResults = this.database.prepare(`
      UPDATE round_results SET display_name = ? WHERE room_id = ? AND player_id = ?
    `)
    const transaction = this.database.transaction(() => {
      updateRoster.run(roomId, playerId, displayName)
      updateResults.run(displayName, roomId, playerId)
    })
    transaction()
  }

  recordRound(roomId: string, round: RoundSnapshot, players: Array<{ playerId: string; displayName: string }>): void {
    this.registerPlayers(roomId, players)
    const now = Date.now()
    const placements = new Map<string, { placement: number; reason: string; points: number }>()
    round.autoWinnerIds.forEach((playerId, index) => placements.set(playerId, { placement: index + 1, reason: 'auto-win', points: 3 }))
    round.finishedOrder.forEach((playerId, index) => placements.set(playerId, { placement: round.autoWinnerIds.length + index + 1, reason: 'finished', points: 2 }))
    if (round.loserPlayerId) {
      const loseReason = round.winnerReason === 'bombed' || round.winnerReason === 'last-card-two' ? round.winnerReason : 'last-player'
      placements.set(round.loserPlayerId, { placement: players.length, reason: loseReason, points: 0 })
    }

    const insert = this.database.prepare(`
      INSERT OR REPLACE INTO round_results
      (room_id, player_id, display_name, round_number, placement, result_reason, points, recorded_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    const transaction = this.database.transaction(() => {
      for (const player of players) {
        const result = placements.get(player.playerId) ?? { placement: players.length, reason: 'not-ranked', points: 0 }
        insert.run(roomId, player.playerId, player.displayName, round.roundNumber, result.placement, result.reason, result.points, now)
      }
    })
    transaction()
  }

  get(roomId: string): LeaderboardEntry[] {
    return this.database.query(`
      SELECT roster.player_id AS playerId, roster.display_name AS displayName,
        COUNT(results.round_number) AS rounds,
        COALESCE(SUM(CASE WHEN results.placement = 1 THEN 1 ELSE 0 END), 0) AS wins,
        COALESCE(SUM(CASE WHEN results.result_reason IN ('last-player', 'bombed', 'last-card-two') THEN 1 ELSE 0 END), 0) AS losses
      FROM room_players AS roster
      LEFT JOIN round_results AS results
        ON results.room_id = roster.room_id AND results.player_id = roster.player_id
      WHERE roster.room_id = ?
      GROUP BY roster.player_id, roster.display_name
      ORDER BY wins DESC, losses ASC, displayName ASC
    `).all(roomId) as LeaderboardEntry[]
  }

  deleteRoom(roomId: string): void {
    const deleteResults = this.database.prepare('DELETE FROM round_results WHERE room_id = ?')
    const deletePlayers = this.database.prepare('DELETE FROM room_players WHERE room_id = ?')
    const transaction = this.database.transaction(() => {
      deleteResults.run(roomId)
      deletePlayers.run(roomId)
    })
    transaction()
  }

  deleteAllRooms(): void {
    const transaction = this.database.transaction(() => {
      this.database.run('DELETE FROM round_results')
      this.database.run('DELETE FROM room_players')
    })
    transaction()
  }
}
