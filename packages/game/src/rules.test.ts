import { describe, expect, test } from 'bun:test'
import { Card } from './types.ts'
import { canBeat, dealCards, discardThrees, evaluateCombination, findFirstBombIds, getBeatingCardIds, hasBomb, makeDeck, sortHand } from './rules.ts'

const card = (rank: Card['rank'], suit: Card['suit'], id = `${rank}-${suit}`): Card => ({ id, deckIndex: 0, rank, suit, playable: true })

describe('game rules', () => {
  test('creates decks with one rank-3 source', () => {
    expect(makeDeck(1)).toHaveLength(52)
    expect(makeDeck(2)).toHaveLength(100)
    expect(makeDeck(2).filter((item) => item.rank === '3')).toHaveLength(4)
  })

  test('requires runs to use one suit', () => {
    expect(evaluateCombination([card('5', 'spades'), card('6', 'spades'), card('7', 'spades')])?.type).toBe('run')
    expect(evaluateCombination([card('5', 'spades'), card('6', 'hearts'), card('7', 'spades')])).toBeNull()
  })

  test('evaluates standard combinations and bombs against single 2', () => {
    expect(evaluateCombination([card('A', 'spades')])?.type).toBe('single')
    expect(evaluateCombination([card('K', 'spades'), card('K', 'hearts')])?.type).toBe('double')
    const bomb = evaluateCombination([card('4', 'spades'), card('4', 'hearts'), card('4', 'diamonds'), card('4', 'clubs')])
    expect(bomb?.isBomb).toBe(true)
    expect(canBeat(evaluateCombination([card('2', 'spades')]), bomb!)).toBe(true)
    expect(canBeat(evaluateCombination([card('2', 'spades'), card('2', 'hearts')]), bomb!)).toBe(false)
    expect(canBeat(evaluateCombination([card('A', 'spades')]), bomb!)).toBe(false)
    expect(canBeat(evaluateCombination([card('A', 'spades')]), evaluateCombination([card('2', 'hearts')])!)).toBe(true)

    const fourFours = evaluateCombination([card('4', 'spades'), card('4', 'hearts'), card('4', 'diamonds'), card('4', 'clubs')], null)
    const fourNines = evaluateCombination([card('9', 'spades'), card('9', 'hearts'), card('9', 'diamonds'), card('9', 'clubs')], fourFours)
    expect(fourFours?.type).toBe('four')
    expect(fourFours?.isBomb).toBe(false)
    expect(canBeat(null, fourFours!)).toBe(true)
    expect(canBeat(fourFours!, fourNines!)).toBe(true)
    expect(canBeat(fourNines!, fourFours!)).toBe(false)
  })

  test('keeps threes visible but locks them', () => {
    const hands = new Map([['one', [card('3', 'spades'), card('4', 'hearts')]], ['two', [card('3', 'clubs'), card('5', 'hearts')]]])
    const result = discardThrees(hands)
    expect(result.threeSpadeOwnerId).toBe('one')
    expect(hands.get('one')).toHaveLength(2)
    expect(hands.get('one')?.[0].playable).toBe(false)
    expect(result.discarded).toHaveLength(2)
  })

  test('sorts hands by rank power then suit', () => {
    const sorted = sortHand([card('3', 'spades'), card('A', 'clubs'), card('2', 'hearts'), card('A', 'spades'), card('K', 'spades')])
    expect(sorted.map((item) => `${item.rank}-${item.suit}`)).toEqual(['2-hearts', 'A-spades', 'A-clubs', 'K-spades', '3-spades'])
  })

  test('deals every card without equal hands', () => {
    const hands = dealCards(makeDeck(1), ['one', 'two', 'three'])
    expect([...hands.values()].reduce((sum, hand) => sum + hand.length, 0)).toBe(52)
  })

  test('identifies cards that can beat the previous play', () => {
    const hand = [
      card('4', 'spades'),
      card('9', 'hearts'),
      card('J', 'clubs'),
      card('J', 'diamonds'),
      card('2', 'spades')
    ]
    const singleTen = evaluateCombination([card('10', 'spades')])!
    expect([...getBeatingCardIds(hand, singleTen)]).toEqual(['J-clubs', 'J-diamonds', '2-spades'])

    const doubleTen = evaluateCombination([card('10', 'spades'), card('10', 'hearts')])!
    expect([...getBeatingCardIds(hand, doubleTen)]).toEqual(['J-clubs', 'J-diamonds'])

    const bombHand = [
      card('4', 'spades'),
      card('4', 'hearts'),
      card('4', 'diamonds'),
      card('4', 'clubs'),
      card('A', 'spades')
    ]
    const singleTwo = evaluateCombination([card('2', 'hearts')])!
    expect([...getBeatingCardIds(bombHand, singleTwo)]).toEqual(['4-spades', '4-hearts', '4-diamonds', '4-clubs'])
    expect(findFirstBombIds(bombHand)).toEqual(['4-spades', '4-hearts', '4-diamonds', '4-clubs'])
    expect(hasBomb(bombHand)).toBe(true)
    expect(hasBomb(hand)).toBe(false)
  })
})
