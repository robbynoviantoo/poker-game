import { describe, expect, test } from 'bun:test'
import { Card } from './types.ts'
import { canBeat, dealCards, discardThrees, evaluateCombination, findFirstBombIds, findSmallestPlayableIds, getBeatingCardIds, hasBomb, makeDeck, sortHand } from './rules.ts'

const card = (rank: Card['rank'], suit: Card['suit'], id = `${rank}-${suit}`): Card => ({ id, deckIndex: 0, rank, suit, playable: true })

describe('game rules', () => {
  test('creates decks with one rank-3 source', () => {
    expect(makeDeck(1)).toHaveLength(52)
    const twoDecks = makeDeck(2)
    expect(twoDecks).toHaveLength(100)
    const threesInTwoDecks = twoDecks.filter((item) => item.rank === '3')
    expect(threesInTwoDecks).toHaveLength(4)
    expect(threesInTwoDecks.every((item) => item.deckIndex === 0)).toBe(true)
    expect(new Set(threesInTwoDecks.map((item) => item.suit)).size).toBe(4)

    const threeDecks = makeDeck(3)
    expect(threeDecks).toHaveLength(148)
    expect(threeDecks.filter((item) => item.rank === '3')).toHaveLength(4)
  })

  test('requires runs and straight bombs (including J-Q-K-A) to use one suit', () => {
    expect(evaluateCombination([card('5', 'spades'), card('6', 'spades'), card('7', 'spades')])?.type).toBe('run')
    expect(evaluateCombination([card('Q', 'spades'), card('K', 'spades'), card('A', 'spades')])?.type).toBe('run')
    expect(evaluateCombination([card('5', 'spades'), card('6', 'hearts'), card('7', 'spades')])).toBeNull()

    const singleTwo = evaluateCombination([card('2', 'spades')])!

    // Same-suit J-Q-K-A is valid as a normal run and as a straight bomb
    const jqkaSameSuit = [card('J', 'hearts'), card('Q', 'hearts'), card('K', 'hearts'), card('A', 'hearts')]
    expect(evaluateCombination(jqkaSameSuit, null)?.type).toBe('run')
    const jqkaSameSuitBomb = evaluateCombination(jqkaSameSuit, singleTwo)
    expect(jqkaSameSuitBomb?.isBomb).toBe(true)
    expect(canBeat(singleTwo, jqkaSameSuitBomb!)).toBe(true)
    expect(hasBomb(jqkaSameSuit)).toBe(true)
    expect(findFirstBombIds(jqkaSameSuit)).toHaveLength(4)
    expect([...getBeatingCardIds(jqkaSameSuit, singleTwo)]).toHaveLength(4)

    // Mixed-suit J-Q-K-A (even 4 different suits) must NOT form a run or a bomb
    const jqkaMixed4Suits = [card('J', 'spades'), card('Q', 'hearts'), card('K', 'diamonds'), card('A', 'clubs')]
    expect(evaluateCombination(jqkaMixed4Suits, null)).toBeNull()
    expect(evaluateCombination(jqkaMixed4Suits, singleTwo)).toBeNull()
    expect(hasBomb(jqkaMixed4Suits)).toBe(false)
    expect(findFirstBombIds(jqkaMixed4Suits)).toEqual([])
    expect([...getBeatingCardIds(jqkaMixed4Suits, singleTwo)]).toEqual([])

    // Other 4-card runs with mixed/different suits (like 8-9-10-J or 10-J-Q-K) must NOT form a bomb
    const eightToJackMixed = [card('8', 'hearts'), card('9', 'spades'), card('10', 'clubs'), card('J', 'diamonds')]
    expect(evaluateCombination(eightToJackMixed, singleTwo)).toBeNull()
    expect(hasBomb(eightToJackMixed)).toBe(false)
    expect(evaluateCombination([card('10', 'spades'), card('J', 'hearts'), card('Q', 'diamonds'), card('K', 'clubs')], singleTwo)).toBeNull()

    // Same-suit 4-card runs (like 8-9-10-J all spades) ARE valid bombs
    expect(evaluateCombination([card('8', 'spades'), card('9', 'spades'), card('10', 'spades'), card('J', 'spades')], singleTwo)?.isBomb).toBe(true)

    // 4-of-a-kind (like four 10s with 4 different suits) ARE valid bombs
    const fourTens = [card('10', 'spades'), card('10', 'hearts'), card('10', 'diamonds'), card('10', 'clubs')]
    expect(evaluateCombination(fourTens, singleTwo)?.isBomb).toBe(true)
    expect(hasBomb(fourTens)).toBe(true)

    // Rank 2 cannot be part of runs or run bombs
    expect(evaluateCombination([card('Q', 'spades'), card('K', 'spades'), card('A', 'spades'), card('2', 'spades')], singleTwo)).toBeNull()
    expect(evaluateCombination([card('K', 'spades'), card('A', 'spades'), card('2', 'spades')], null)).toBeNull()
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

  test('picks smallest legal combination for AFK auto-play on lead and respond', () => {
    const hand = [
      card('5', 'hearts'),
      card('5', 'spades'),
      card('6', 'hearts'),
      card('7', 'hearts'),
      card('9', 'clubs'),
      card('J', 'diamonds'),
      card('J', 'clubs')
    ]

    // Lead picks weakest single card (5 of hearts)
    expect(findSmallestPlayableIds(hand, null)).toEqual(['5-hearts'])

    // Single respond picks weakest beating card
    const singleEight = evaluateCombination([card('8', 'spades')])!
    expect(findSmallestPlayableIds(hand, singleEight)).toEqual(['9-clubs'])

    // Double respond picks weakest beating pair
    const doubleSix = evaluateCombination([card('6', 'spades'), card('6', 'diamonds')])!
    expect(findSmallestPlayableIds(hand, doubleSix)).toEqual(['J-clubs', 'J-diamonds'])

    // Run respond picks weakest beating run
    const runLow = evaluateCombination([card('4', 'spades'), card('5', 'spades'), card('6', 'spades')])!
    expect(findSmallestPlayableIds(hand, runLow)).toEqual(['5-hearts', '6-hearts', '7-hearts'])

    // Returns null if unable to beat
    const tripleTen = evaluateCombination([card('10', 'spades'), card('10', 'hearts'), card('10', 'clubs')])!
    expect(findSmallestPlayableIds(hand, tripleTen)).toBeNull()
  })
})
