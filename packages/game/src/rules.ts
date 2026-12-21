import { type Card, type Combination, type Rank, RANKS, SUITS, type Suit } from './types.ts'

const strength = new Map<Rank, number>(RANKS.map((rank, index) => [rank, RANKS.length - index]))
const naturalRunRanks: Rank[] = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']
const suitOrder = new Map(SUITS.map((suit, index) => [suit, index]))
const SUIT_PERMUTATIONS: readonly [Suit, Suit, Suit, Suit][] = (() => {
  const result: [Suit, Suit, Suit, Suit][] = []
  for (const s0 of SUITS) {
    for (const s1 of SUITS) {
      if (s1 === s0) continue
      for (const s2 of SUITS) {
        if (s2 === s0 || s2 === s1) continue
        for (const s3 of SUITS) {
          if (s3 === s0 || s3 === s1 || s3 === s2) continue
          result.push([s0, s1, s2, s3])
        }
      }
    }
  }
  return result
})()

export function rankStrength(rank: Rank): number {
  return strength.get(rank) ?? 0
}

export function makeDeck(deckCount: number): Card[] {
  if (!Number.isInteger(deckCount) || deckCount < 1 || deckCount > 60) throw new Error('deckCount must be between 1 and 60')
  const cards: Card[] = []
  for (let deckIndex = 0; deckIndex < deckCount; deckIndex += 1) {
    const ranks = deckIndex === 0 ? RANKS : RANKS.filter((rank) => rank !== '3')
    for (const rank of ranks) for (const suit of SUITS) cards.push({ id: `${deckIndex}-${rank}-${suit}`, deckIndex, rank, suit, playable: true })
  }
  return cards
}

export function shuffle<T>(items: T[], random: () => number = Math.random): T[] {
  const result = [...items]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const target = Math.floor(random() * (index + 1))
    ;[result[index], result[target]] = [result[target], result[index]]
  }
  return result
}

export function evaluateCombination(cards: Card[], previous?: Combination | null): Combination | null {
  if (cards.length === 0 || cards.some((card) => card.playable === false)) return null
  const uniqueRanks = new Set(cards.map((card) => card.rank))
  const uniqueSuits = new Set(cards.map((card) => card.suit))
  const sortedRanks = [...uniqueRanks].sort((left, right) => naturalRunRanks.indexOf(left) - naturalRunRanks.indexOf(right))
  const sameRank = uniqueRanks.size === 1
  const sameSuit = uniqueSuits.size === 1
  const isFourRankBomb = cards.length === 4 && sameRank && uniqueSuits.size === 4
  const isFourRunBomb = cards.length === 4 && uniqueRanks.size === 4 && isNaturalRun(sortedRanks) && (sameSuit || uniqueSuits.size === 4)
  const allowBombContext = previous === undefined || (previous !== null && previous.type === 'single' && previous.highRank === '2')

  if ((isFourRankBomb || isFourRunBomb) && allowBombContext) {
    return { type: 'bomb', cards, highRank: sortedRanks[sortedRanks.length - 1] ?? cards[0].rank, length: cards.length, isBomb: true }
  }
  if (cards.length === 1) return { type: 'single', cards, highRank: cards[0].rank, length: 1, isBomb: false }
  if (cards.length === 2 && sameRank) return { type: 'double', cards, highRank: cards[0].rank, length: 2, isBomb: false }
  if (cards.length === 3 && sameRank) return { type: 'triple', cards, highRank: cards[0].rank, length: 3, isBomb: false }
  if (cards.length === 4 && sameRank) return { type: 'four', cards, highRank: cards[0].rank, length: 4, isBomb: false }
  if (cards.length >= 3 && uniqueRanks.size === cards.length && sameSuit && isNaturalRun(sortedRanks)) return { type: 'run', cards, highRank: sortedRanks[sortedRanks.length - 1], length: cards.length, isBomb: false }
  return null
}

function isNaturalRun(ranks: Rank[]): boolean {
  if (ranks.length < 3) return false
  const indexes = ranks.map((rank) => naturalRunRanks.indexOf(rank)).sort((left, right) => left - right)
  if (indexes[0] < 0) return false
  return indexes.every((value, index) => index === 0 || value === indexes[index - 1] + 1)
}

export function canBeat(previous: Combination | null, next: Combination): boolean {
  if (!previous) return !next.isBomb
  if (next.isBomb) return previous.type === 'single' && previous.highRank === '2'
  if (previous.isBomb || previous.type !== next.type || previous.length !== next.length) return false
  if (previous.type === 'run') return naturalRunRanks.indexOf(next.highRank) > naturalRunRanks.indexOf(previous.highRank)
  return rankStrength(next.highRank) > rankStrength(previous.highRank)
}

function indexBombCandidates(playableCards: Card[]) {
  const byRankSuit = new Map<Rank, Map<Suit, Card[]>>()
  const bySuitRank = new Map<Suit, Map<Rank, Card[]>>()

  for (const card of playableCards) {
    let rankSuits = byRankSuit.get(card.rank)
    if (!rankSuits) {
      rankSuits = new Map<Suit, Card[]>()
      byRankSuit.set(card.rank, rankSuits)
    }
    const rankSuitGroup = rankSuits.get(card.suit) ?? []
    rankSuitGroup.push(card)
    rankSuits.set(card.suit, rankSuitGroup)

    let suitRanks = bySuitRank.get(card.suit)
    if (!suitRanks) {
      suitRanks = new Map<Rank, Card[]>()
      bySuitRank.set(card.suit, suitRanks)
    }
    const suitRankGroup = suitRanks.get(card.rank) ?? []
    suitRankGroup.push(card)
    suitRanks.set(card.rank, suitRankGroup)
  }

  return { byRankSuit, bySuitRank }
}

function getBombCardIds(playableCards: Card[]): Set<string> {
  const result = new Set<string>()
  const { byRankSuit, bySuitRank } = indexBombCandidates(playableCards)

  for (const rankSuits of byRankSuit.values()) {
    if (rankSuits.size === 4) {
      for (const cards of rankSuits.values()) {
        for (const card of cards) result.add(card.id)
      }
    }
  }

  for (let start = 0; start <= naturalRunRanks.length - 4; start += 1) {
    const window = naturalRunRanks.slice(start, start + 4)

    for (const suitRanks of bySuitRank.values()) {
      if (window.every((rank) => suitRanks.has(rank))) {
        for (const rank of window) {
          for (const card of suitRanks.get(rank) ?? []) result.add(card.id)
        }
      }
    }

    for (const suitsPerm of SUIT_PERMUTATIONS) {
      if (window.every((rank, idx) => byRankSuit.get(rank)?.has(suitsPerm[idx]))) {
        window.forEach((rank, idx) => {
          for (const card of byRankSuit.get(rank)?.get(suitsPerm[idx]) ?? []) result.add(card.id)
        })
      }
    }
  }

  return result
}

/** Returns true if the hand contains at least one playable bomb against single 2. */
export function hasBomb(hand: Card[]): boolean {
  return getBombCardIds(hand.filter((card) => card.playable !== false)).size > 0
}

/** Returns card IDs for the first valid 4-card bomb found in `hand`. */
export function findFirstBombIds(hand: Card[]): string[] {
  const playableCards = hand.filter((card) => card.playable !== false)
  const { byRankSuit, bySuitRank } = indexBombCandidates(playableCards)

  for (const rankSuits of byRankSuit.values()) {
    if (rankSuits.size === 4) {
      return [...rankSuits.values()].map((cards) => cards[0].id)
    }
  }

  for (let start = 0; start <= naturalRunRanks.length - 4; start += 1) {
    const window = naturalRunRanks.slice(start, start + 4)

    for (const suitRanks of bySuitRank.values()) {
      if (window.every((rank) => suitRanks.has(rank))) {
        return window.map((rank) => suitRanks.get(rank)![0].id)
      }
    }

    for (const suitsPerm of SUIT_PERMUTATIONS) {
      if (window.every((rank, idx) => byRankSuit.get(rank)?.has(suitsPerm[idx]))) {
        return window.map((rank, idx) => byRankSuit.get(rank)!.get(suitsPerm[idx])![0].id)
      }
    }
  }

  return []
}

/**
 * Returns IDs of playable cards in `hand` that can participate in at least one
 * valid combination capable of beating `previous`.
 */
export function getBeatingCardIds(hand: Card[], previous: Combination | null): Set<string> {
  const playableCards = hand.filter((card) => card.playable !== false)
  if (!previous) return new Set(playableCards.map((card) => card.id))
  if (previous.isBomb) return new Set()

  if (previous.type === 'single') {
    if (previous.highRank === '2') return getBombCardIds(playableCards)
    const targetStrength = rankStrength(previous.highRank)
    return new Set(playableCards.filter((card) => rankStrength(card.rank) > targetStrength).map((card) => card.id))
  }

  if (previous.type === 'double' || previous.type === 'triple' || previous.type === 'four') {
    const targetStrength = rankStrength(previous.highRank)
    const byRank = new Map<Rank, Card[]>()
    for (const card of playableCards) {
      if (rankStrength(card.rank) <= targetStrength) continue
      const group = byRank.get(card.rank) ?? []
      group.push(card)
      byRank.set(card.rank, group)
    }
    const result = new Set<string>()
    for (const group of byRank.values()) {
      if (group.length >= previous.length) {
        for (const card of group) result.add(card.id)
      }
    }
    return result
  }

  // previous.type === 'run'
  const prevHighIndex = naturalRunRanks.indexOf(previous.highRank)
  const bySuit = new Map<Suit, Map<Rank, Card[]>>()
  for (const card of playableCards) {
    if (!naturalRunRanks.includes(card.rank)) continue
    let suitRanks = bySuit.get(card.suit)
    if (!suitRanks) {
      suitRanks = new Map<Rank, Card[]>()
      bySuit.set(card.suit, suitRanks)
    }
    const group = suitRanks.get(card.rank) ?? []
    group.push(card)
    suitRanks.set(card.rank, group)
  }

  const result = new Set<string>()
  for (const suitRanks of bySuit.values()) {
    for (let start = 0; start <= naturalRunRanks.length - previous.length; start += 1) {
      const endIndex = start + previous.length - 1
      if (endIndex <= prevHighIndex) continue
      const window = naturalRunRanks.slice(start, start + previous.length)
      if (window.every((rank) => suitRanks.has(rank))) {
        for (const rank of window) {
          for (const card of suitRanks.get(rank) ?? []) result.add(card.id)
        }
      }
    }
  }
  return result
}

export function dealCards(cards: Card[], playerIds: string[]): Map<string, Card[]> {
  if (playerIds.length === 0) throw new Error('At least one player is required')
  const hands = new Map(playerIds.map((playerId) => [playerId, [] as Card[]]))
  cards.forEach((card, index) => hands.get(playerIds[index % playerIds.length])?.push(card))
  return hands
}

export function discardThrees(hands: Map<string, Card[]>): { discarded: Card[]; threeSpadeOwnerId: string | null } {
  const discarded: Card[] = []
  let threeSpadeOwnerId: string | null = null
  for (const [playerId, hand] of hands) for (const card of hand) {
    if (card.rank === '3') {
      card.playable = false
      discarded.push(card)
      if (card.suit === 'spades') threeSpadeOwnerId = playerId
    }
  }
  return { discarded, threeSpadeOwnerId }
}

export function hasPlayableCards(hand: Card[]): boolean {
  return hand.some((card) => card.playable !== false)
}

export function sortHand(cards: Card[]): Card[] {
  return [...cards].sort((left, right) => rankStrength(right.rank) - rankStrength(left.rank)
    || (suitOrder.get(left.suit) ?? 0) - (suitOrder.get(right.suit) ?? 0)
    || left.deckIndex - right.deckIndex)
}

export function nextPlayer(playerIds: string[], currentId: string, eligible: (playerId: string) => boolean): string | null {
  const start = playerIds.indexOf(currentId)
  if (start < 0) return playerIds.find(eligible) ?? null
  for (let offset = 1; offset <= playerIds.length; offset += 1) {
    const candidate = playerIds[(start + offset) % playerIds.length]
    if (eligible(candidate)) return candidate
  }
  return null
}

/**
 * Picks the smallest legal combination in `hand` for AFK auto-play:
 * - On lead (`previous === null`): plays the weakest single card.
 * - On respond: plays the weakest valid combination beating `previous`, or `null` if none exists (pass).
 */
export function findSmallestPlayableIds(hand: Card[], previous: Combination | null): string[] | null {
  const playable = [...hand]
    .filter((card) => card.playable !== false)
    .sort((left, right) => rankStrength(left.rank) - rankStrength(right.rank)
      || (suitOrder.get(right.suit) ?? 0) - (suitOrder.get(left.suit) ?? 0)
      || left.deckIndex - right.deckIndex)

  if (playable.length === 0) return null
  if (!previous) return [playable[0].id]
  if (previous.isBomb || (previous.type === 'single' && previous.highRank === '2')) return null

  if (previous.type === 'single') {
    const targetStrength = rankStrength(previous.highRank)
    const match = playable.find((card) => rankStrength(card.rank) > targetStrength)
    return match ? [match.id] : null
  }

  if (previous.type === 'double' || previous.type === 'triple' || previous.type === 'four') {
    const targetStrength = rankStrength(previous.highRank)
    const byRank = new Map<Rank, Card[]>()
    for (const card of playable) {
      if (rankStrength(card.rank) <= targetStrength) continue
      const group = byRank.get(card.rank) ?? []
      group.push(card)
      byRank.set(card.rank, group)
    }
    const orderedGroups = [...byRank.entries()]
      .filter(([, group]) => group.length >= previous.length)
      .sort((a, b) => rankStrength(a[0]) - rankStrength(b[0]))
    const best = orderedGroups[0]?.[1]
    return best ? best.slice(0, previous.length).map((card) => card.id) : null
  }

  // previous.type === 'run'
  const prevHighIndex = naturalRunRanks.indexOf(previous.highRank)
  const bySuit = new Map<Suit, Map<Rank, Card>>()
  for (const card of playable) {
    if (!naturalRunRanks.includes(card.rank)) continue
    let suitRanks = bySuit.get(card.suit)
    if (!suitRanks) {
      suitRanks = new Map<Rank, Card>()
      bySuit.set(card.suit, suitRanks)
    }
    if (!suitRanks.has(card.rank)) suitRanks.set(card.rank, card)
  }

  for (let start = 0; start <= naturalRunRanks.length - previous.length; start += 1) {
    const endIndex = start + previous.length - 1
    if (endIndex <= prevHighIndex) continue
    const window = naturalRunRanks.slice(start, start + previous.length)
    for (const suit of [...SUITS].reverse()) {
      const suitRanks = bySuit.get(suit)
      if (suitRanks && window.every((rank) => suitRanks.has(rank))) {
        return window.map((rank) => suitRanks.get(rank)!.id)
      }
    }
  }

  return null
}

export function isRank(value: string): value is Rank { return RANKS.includes(value as Rank) }
export function isSuit(value: string): value is Suit { return SUITS.includes(value as Suit) }
