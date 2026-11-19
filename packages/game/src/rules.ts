import { Card, Combination, Rank, RANKS, SUITS, Suit } from './types.ts'

const strength = new Map<Rank, number>(RANKS.map((rank, index) => [rank, RANKS.length - index]))
const naturalRunRanks: Rank[] = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K']
const suitOrder = new Map(SUITS.map((suit, index) => [suit, index]))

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

export function evaluateCombination(cards: Card[]): Combination | null {
  if (cards.length === 0 || cards.some((card) => card.playable === false)) return null
  const uniqueRanks = new Set(cards.map((card) => card.rank))
  const uniqueSuits = new Set(cards.map((card) => card.suit))
  const sortedRanks = [...uniqueRanks].sort((left, right) => naturalRunRanks.indexOf(left) - naturalRunRanks.indexOf(right))
  const sameRank = uniqueRanks.size === 1
  const sameSuit = uniqueSuits.size === 1
  const isFourRankBomb = cards.length === 4 && sameRank && uniqueSuits.size === 4
  const isFourRunBomb = cards.length === 4 && sameSuit && isNaturalRun(sortedRanks)

  if (isFourRankBomb || isFourRunBomb) return { type: 'bomb', cards, highRank: sortedRanks[sortedRanks.length - 1] ?? cards[0].rank, length: cards.length, isBomb: true }
  if (cards.length === 1) return { type: 'single', cards, highRank: cards[0].rank, length: 1, isBomb: false }
  if (cards.length === 2 && sameRank) return { type: 'double', cards, highRank: cards[0].rank, length: 2, isBomb: false }
  if (cards.length === 3 && sameRank) return { type: 'triple', cards, highRank: cards[0].rank, length: 3, isBomb: false }
  if (cards.length >= 3 && uniqueRanks.size === cards.length && sameSuit && isNaturalRun(sortedRanks)) return { type: 'run', cards, highRank: sortedRanks[sortedRanks.length - 1], length: cards.length, isBomb: false }
  return null
}

function isNaturalRun(ranks: Rank[]): boolean {
  if (ranks.length < 3) return false
  const indexes = ranks.map((rank) => naturalRunRanks.indexOf(rank)).sort((left, right) => left - right)
  return indexes.every((value, index) => index === 0 || value === indexes[index - 1] + 1)
}

export function canBeat(previous: Combination | null, next: Combination): boolean {
  if (!previous) return !next.isBomb
  if (next.isBomb) return previous.type === 'single' && previous.highRank === '2'
  if (previous.isBomb || previous.type !== next.type || previous.length !== next.length) return false
  if (previous.type === 'run') return naturalRunRanks.indexOf(next.highRank) > naturalRunRanks.indexOf(previous.highRank)
  return rankStrength(next.highRank) > rankStrength(previous.highRank)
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

export function isRank(value: string): value is Rank { return RANKS.includes(value as Rank) }
export function isSuit(value: string): value is Suit { return SUITS.includes(value as Suit) }
