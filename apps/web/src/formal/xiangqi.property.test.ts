import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  applyMove,
  initialBoard,
  pieceAt,
  replayMoves,
  sameSquare,
  type BoardState,
  type LessonMove,
  type Piece,
  type PieceKind,
  type Side,
} from '../core/xiangqi'

const sideArb = fc.constantFrom<Side>('red', 'black')
const kindArb = fc.constantFrom<PieceKind>(
  'general',
  'advisor',
  'elephant',
  'horse',
  'chariot',
  'cannon',
  'soldier',
)
const squareArb = fc.record({
  file: fc.integer({ min: 0, max: 8 }),
  rank: fc.integer({ min: 0, max: 9 }),
})

const boardArb: fc.Arbitrary<BoardState> = fc
  .array(fc.tuple(squareArb, sideArb, kindArb), { maxLength: 45 })
  .map((entries) => {
    const seen = new Set<string>()
    const board: BoardState = []
    for (const [position, side, kind] of entries) {
      const key = `${position.file},${position.rank}`
      if (seen.has(key)) continue
      seen.add(key)
      board.push({
        id: `p-${board.length}`,
        side,
        kind,
        label: kind,
        position: { ...position },
      })
    }
    return board
  })

function applyReference(board: BoardState, move: LessonMove): BoardState {
  const moving = board.find((piece) => piece.side === move.side && sameSquare(piece.position, move.from))
  if (!moving) throw new Error('no piece')
  return board
    .filter((piece) => piece.id === moving.id || !sameSquare(piece.position, move.to))
    .map((piece) => (piece.id === moving.id ? { ...piece, position: { ...move.to } } : { ...piece }))
}

function assertBoardShape(board: BoardState) {
  const ids = new Set(board.map((piece) => piece.id))
  const squares = new Set(board.map((piece) => `${piece.position.file},${piece.position.rank}`))
  expect(ids.size).toBe(board.length)
  expect(squares.size).toBe(board.length)
  for (const piece of board) {
    expect(piece.position.file).toBeGreaterThanOrEqual(0)
    expect(piece.position.file).toBeLessThanOrEqual(8)
    expect(piece.position.rank).toBeGreaterThanOrEqual(0)
    expect(piece.position.rank).toBeLessThanOrEqual(9)
  }
}

describe('xiangqi replay (property)', () => {
  it('initialBoard has unique ids, unique squares and both generals in their palaces', () => {
    assertBoardShape(initialBoard)
    expect(initialBoard).toHaveLength(32)
    const redGeneral = pieceAt(initialBoard, { file: 4, rank: 9 })
    const blackGeneral = pieceAt(initialBoard, { file: 4, rank: 0 })
    expect(redGeneral?.kind).toBe('general')
    expect(redGeneral?.side).toBe('red')
    expect(blackGeneral?.kind).toBe('general')
    expect(blackGeneral?.side).toBe('black')
  })

  it('applyMove matches the reference board and conserves pieces except captures', () => {
    fc.assert(
      fc.property(boardArb, squareArb, squareArb, sideArb, (board, from, to, side) => {
        const move: LessonMove = { id: 'm', side, from, to, comment: '' }
        const moving = board.find((piece) => piece.side === side && sameSquare(piece.position, from))
        if (!moving) {
          expect(() => applyMove(board, move)).toThrow(/Cannot replay move/)
          return
        }
        const snapshot = JSON.stringify(board)
        const next = applyMove(board, move)
        expect(JSON.stringify(board)).toBe(snapshot)
        assertBoardShape(next)

        const captured = board.find((piece) => piece.id !== moving.id && sameSquare(piece.position, to))
        expect(next).toHaveLength(board.length - (captured ? 1 : 0))
        expect(next.map((piece) => piece.id)).not.toContain(captured?.id)
        const moved = next.find((piece) => piece.id === moving.id)
        expect(moved).toEqual({ ...moving, position: to })
        for (const piece of board) {
          if (piece.id === moving.id || piece.id === captured?.id) continue
          expect(next.find((item) => item.id === piece.id)).toEqual(piece)
        }
        expect(next).toEqual(applyReference(board, move))
      }),
      { numRuns: 200 },
    )
  })

  it('applyMove throws for an empty source and never mutates the input', () => {
    fc.assert(
      fc.property(boardArb, squareArb, squareArb, sideArb, (board, from, to, side) => {
        const move: LessonMove = { id: 'm', side, from, to, comment: '' }
        const snapshot = JSON.stringify(board)
        const moving = board.find((piece) => piece.side === side && sameSquare(piece.position, from))
        if (moving) {
          applyMove(board, move)
        } else {
          expect(() => applyMove(board, move)).toThrow(/Cannot replay move/)
        }
        expect(JSON.stringify(board)).toBe(snapshot)
      }),
      { numRuns: 200 },
    )
  })

  it('random replay sequences match a reference replay and piece conservation', () => {
    const sequenceArb = fc
      .array(
        fc.record({
          pick: fc.nat({ max: 1_000_000 }),
          to: squareArb,
        }),
        { maxLength: 40 },
      )
      .map((operations) => {
        let board: BoardState = initialBoard.map((piece) => ({ ...piece, position: { ...piece.position } }))
        const moves: LessonMove[] = []
        let captures = 0
        for (const operation of operations) {
          if (!board.length) break
          const source = board[operation.pick % board.length]
          const target = pieceAt(board, operation.to)
          if (target && target.id !== source.id) captures += 1
          const move: LessonMove = {
            id: `m-${moves.length}`,
            side: source.side,
            from: { ...source.position },
            to: { ...operation.to },
            comment: '',
          }
          moves.push(move)
          board = applyMove(board, move)
        }
        return { moves, finalBoard: board, captures }
      })

    fc.assert(
      fc.property(sequenceArb, ({ moves, finalBoard, captures }) => {
        const replay = replayMoves(initialBoard, moves)
        expect(replay).toEqual(finalBoard)
        expect(replay).toHaveLength(32 - captures)
        assertBoardShape(replay)

        const reference = moves.reduce<BoardState>((board, move) => applyReference(board, move), initialBoard)
        expect(replay).toEqual(reference)
      }),
      { numRuns: 150 },
    )
  })

  it('pieceAt and sameSquare agree with linear scan for every square', () => {
    fc.assert(
      fc.property(boardArb, squareArb, (board, coordinate) => {
        const expected = board.find((piece) => sameSquare(piece.position, coordinate))
        expect(pieceAt(board, coordinate)).toEqual(expected)
        expect(sameSquare(coordinate, coordinate)).toBe(true)
      }),
      { numRuns: 150 },
    )
  })

  it('a piece keeps its identity and side when it moves and captures', () => {
    const piece: Piece = {
      id: 'x',
      side: 'red',
      kind: 'chariot',
      label: '车',
      position: { file: 0, rank: 9 },
    }
    const victim: Piece = {
      id: 'y',
      side: 'black',
      kind: 'soldier',
      label: '卒',
      position: { file: 0, rank: 0 },
    }
    const next = applyMove([piece, victim], {
      id: 'm',
      side: 'red',
      from: { file: 0, rank: 9 },
      to: { file: 0, rank: 0 },
      comment: '',
    })
    expect(next).toEqual([{ ...piece, position: { file: 0, rank: 0 } }])
  })
})
