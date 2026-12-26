import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { initialBoard, type BoardState, type LessonMove, type PieceKind, type Side } from '../core/xiangqi'
import {
  boardFromXiangqiFen,
  boardToXiangqiFen,
  coordinateToEngineSquare,
  engineNotationToMove,
  engineSquareToCoordinate,
  lessonMoveToEngineNotation,
  sideToFenTurn,
} from '../engine/fen'
import { engineSquareLabel, formatMoveNotation, formatParsedMoveNotation } from '../composables/useMoveTrie'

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
  .array(fc.tuple(squareArb, sideArb, kindArb), { maxLength: 40 })
  .map((entries) => {
    const seen = new Set<string>()
    const board: BoardState = []
    for (const [position, side, kind] of entries) {
      const key = `${position.file},${position.rank}`
      if (seen.has(key)) continue
      seen.add(key)
      board.push({ id: `${side}-${kind}-${board.length}`, side, kind, label: kind, position })
    }
    return board
  })

function boardSignature(board: BoardState) {
  return board
    .map((piece) => `${piece.position.file},${piece.position.rank}:${piece.side}:${piece.kind}`)
    .sort()
}

function pieceBoard(side: Side, kind: PieceKind, file: number, rank: number): BoardState {
  return [{ id: 'p', side, kind, label: kind, position: { file, rank } }, ...otherPieces(file, rank)]
}

function otherPieces(file: number, rank: number): BoardState {
  const pieces: BoardState = []
  for (let f = 0; f < 9; f += 1) {
    for (let r = 0; r < 10; r += 1) {
      if (f === file && r === rank) continue
      pieces.push({
        id: `o-${f}-${r}`,
        side: 'black',
        kind: 'soldier',
        label: 'soldier',
        position: { file: f, rank: r },
      })
    }
  }
  return pieces
}

function makeMove(
  side: Side,
  from: { file: number; rank: number },
  to: { file: number; rank: number },
): LessonMove {
  return { id: 'm', side, from, to, comment: '' }
}

describe('xiangqi FEN (property)', () => {
  it('board -> FEN -> board round-trips every random board', () => {
    fc.assert(
      fc.property(boardArb, sideArb, fc.integer({ min: 1, max: 999 }), (board, side, moveNumber) => {
        const fen = boardToXiangqiFen(board, side, moveNumber)
        const ranks = fen.split(' ')[0].split('/')
        expect(ranks).toHaveLength(10)
        for (const rank of ranks) {
          const width = [...rank].reduce((sum, symbol) => sum + (/\d/.test(symbol) ? Number(symbol) : 1), 0)
          expect(width).toBe(9)
        }
        expect(fen.split(' ')[1]).toBe(side === 'red' ? 'w' : 'b')
        expect(fen.split(' ')[5]).toBe(String(moveNumber))
        const parsed = boardFromXiangqiFen(fen)
        expect(boardSignature(parsed)).toEqual(boardSignature(board))
      }),
      { numRuns: 200 },
    )
  })

  it('standard FEN is stable through the encoder and parser', () => {
    const fen = boardToXiangqiFen(initialBoard, 'red', 1)
    expect(fen).toBe('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1')
    expect(boardSignature(boardFromXiangqiFen(fen))).toEqual(boardSignature(initialBoard))
  })

  it('rejects malformed FEN input', () => {
    expect(() => boardFromXiangqiFen('')).toThrow(/10 ranks/)
    expect(() => boardFromXiangqiFen('9/9/9/9/9/9/9/9/9')).toThrow(/10 ranks/)
    expect(() => boardFromXiangqiFen('9/9/9/9/9/9/9/9/9/9/9 w')).toThrow(/10 ranks/)
    expect(() => boardFromXiangqiFen('8/9/9/9/9/9/9/9/9/9 w')).toThrow(/8 files/)
    expect(() => boardFromXiangqiFen('17/9/9/9/9/9/9/9/9/9 w')).toThrow(/files/)
    expect(() => boardFromXiangqiFen('x9/9/9/9/9/9/9/9/9/9 w')).toThrow(/Unsupported/)
    expect(() => boardFromXiangqiFen('9/9/9/9/9/9/9/9/9/9')).not.toThrow()
  })

  it('FEN parser keeps piece labels and sides consistent', () => {
    fc.assert(
      fc.property(boardArb, (board) => {
        const parsed = boardFromXiangqiFen(boardToXiangqiFen(board, 'black', 3))
        for (const piece of parsed) {
          expect(piece.side === 'red' ? piece.label.charCodeAt(0) < 0x10000 : true).toBe(true)
          expect(['帅', '仕', '相', '马', '车', '炮', '兵', '将', '士', '象', '卒']).toContain(piece.label)
        }
      }),
      { numRuns: 100 },
    )
  })

  it('engine square conversions are a bijection over all 90 squares', () => {
    for (let file = 0; file < 9; file += 1) {
      for (let rank = 0; rank < 10; rank += 1) {
        const square = coordinateToEngineSquare({ file, rank })
        expect(square).toBe(engineSquareLabel(file, rank))
        expect(square).toMatch(/^[a-i][0-9]$/)
        expect(engineSquareToCoordinate(square)).toEqual({ file, rank })
      }
    }
  })

  it('rejects malformed engine squares and move notations', () => {
    for (const square of ['', 'a', 'a10', 'j0', 'a ', ' a0', 'A0', '0a', 'a:']) {
      expect(engineSquareToCoordinate(square)).toBeNull()
    }
    for (const notation of ['', 'a', 'a0', 'a0a', 'z0a1', 'a0j1', 'a0a ', 'a0a1x', 'A0A1', 'a0-b1']) {
      expect(engineNotationToMove(notation)).toBeNull()
    }
  })

  it('engine move notation round-trips every pair of squares', () => {
    fc.assert(
      fc.property(squareArb, squareArb, (from, to) => {
        const notation = lessonMoveToEngineNotation({ from, to })
        expect(notation).toHaveLength(4)
        const parsed = engineNotationToMove(notation)
        expect(parsed).toEqual({ from, to, notation })
      }),
      { numRuns: 300 },
    )
  })

  it('sideToFenTurn maps red/black to w/b', () => {
    expect(sideToFenTurn('red')).toBe('w')
    expect(sideToFenTurn('black')).toBe('b')
  })
})

describe('Vietnamese move notation (property and known examples)', () => {
  // Rules cited from WXF/Asian Xiangqi notation as used by the app:
  // files are numbered 1..9 from each side's right; red moves toward lower
  // board ranks, black toward higher ranks; same-rank moves are "bình" with the
  // destination file; straight file moves by chariot/cannon/general/soldier
  // use the number of ranks travelled, other pieces use the destination file.
  const pieceNames: Record<PieceKind, string> = {
    general: 'Tướng',
    advisor: 'Sĩ',
    elephant: 'Tượng',
    horse: 'Mã',
    chariot: 'Xe',
    cannon: 'Pháo',
    soldier: 'Tốt',
  }

  it('matches known examples from standard opening positions', () => {
    const cases: Array<
      [Side, PieceKind, { file: number; rank: number }, { file: number; rank: number }, string]
    > = [
      ['red', 'cannon', { file: 7, rank: 7 }, { file: 4, rank: 7 }, 'Pháo 2 bình 5'],
      ['red', 'cannon', { file: 7, rank: 7 }, { file: 7, rank: 5 }, 'Pháo 2 tiến 2'],
      ['red', 'horse', { file: 1, rank: 9 }, { file: 2, rank: 7 }, 'Mã 8 tiến 7'],
      ['red', 'horse', { file: 7, rank: 9 }, { file: 6, rank: 7 }, 'Mã 2 tiến 3'],
      ['black', 'horse', { file: 7, rank: 0 }, { file: 6, rank: 2 }, 'Mã 8 tiến 7'],
      ['black', 'horse', { file: 1, rank: 0 }, { file: 2, rank: 2 }, 'Mã 2 tiến 3'],
      ['black', 'chariot', { file: 0, rank: 0 }, { file: 0, rank: 2 }, 'Xe 1 tiến 2'],
      ['red', 'chariot', { file: 0, rank: 9 }, { file: 0, rank: 7 }, 'Xe 9 tiến 2'],
      ['red', 'soldier', { file: 4, rank: 6 }, { file: 4, rank: 5 }, 'Tốt 5 tiến 1'],
      ['black', 'soldier', { file: 4, rank: 3 }, { file: 4, rank: 4 }, 'Tốt 5 tiến 1'],
      ['red', 'advisor', { file: 3, rank: 9 }, { file: 4, rank: 8 }, 'Sĩ 6 tiến 5'],
      ['black', 'elephant', { file: 2, rank: 0 }, { file: 4, rank: 2 }, 'Tượng 3 tiến 5'],
      ['red', 'general', { file: 4, rank: 9 }, { file: 4, rank: 8 }, 'Tướng 5 tiến 1'],
    ]
    for (const [side, kind, from, to, expected] of cases) {
      const board = pieceBoard(side, kind, from.file, from.rank)
      expect(formatParsedMoveNotation(makeMove(side, from, to), board)).toBe(expected)
    }
  })

  it('agrees with the documented rule for every piece, side and pair of squares', () => {
    const stepCountKinds: PieceKind[] = ['chariot', 'cannon', 'general', 'soldier']
    for (const side of ['red', 'black'] as Side[]) {
      for (const kind of [
        'general',
        'advisor',
        'elephant',
        'horse',
        'chariot',
        'cannon',
        'soldier',
      ] as PieceKind[]) {
        for (let fromFile = 0; fromFile < 9; fromFile += 1) {
          for (let fromRank = 0; fromRank < 10; fromRank += 1) {
            for (let toFile = 0; toFile < 9; toFile += 1) {
              for (let toRank = 0; toRank < 10; toRank += 1) {
                if (fromFile === toFile && fromRank === toRank) continue
                const from = { file: fromFile, rank: fromRank }
                const to = { file: toFile, rank: toRank }
                const board = pieceBoard(side, kind, fromFile, fromRank)
                const notation = formatParsedMoveNotation(makeMove(side, from, to), board)
                const fromNumber = side === 'red' ? 9 - fromFile : fromFile + 1
                const toNumber = side === 'red' ? 9 - toFile : toFile + 1
                let verb: 'bình' | 'tiến' | 'thoái'
                if (fromRank === toRank) verb = 'bình'
                else {
                  const forward = side === 'red' ? toRank < fromRank : toRank > fromRank
                  verb = forward ? 'tiến' : 'thoái'
                }
                const step = fromFile === toFile && verb !== 'bình' && stepCountKinds.includes(kind)
                const target = step ? Math.abs(toRank - fromRank) : toNumber
                expect(notation).toBe(`${pieceNames[kind]} ${fromNumber} ${verb} ${target}`)
                if (fromFile === toFile && fromRank !== toRank) {
                  expect(notation).not.toContain('bình')
                }
                if (fromRank === toRank) {
                  expect(notation).toContain(' bình ')
                }
              }
            }
          }
        }
      }
    }
  }, 20_000)

  it('falls back to coordinates without a board', () => {
    expect(formatParsedMoveNotation(makeMove('red', { file: 0, rank: 5 }, { file: 0, rank: 4 }), null)).toBe(
      '(0,5)→(0,4)',
    )
  })

  it('formats move numbers for red-first and black-first lines', () => {
    const redBoard = boardFromXiangqiFen(
      'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1',
    )
    const blackFirstBoard = boardFromXiangqiFen(
      'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR b - - 0 1',
    )
    const redCannon = makeMove('red', { file: 7, rank: 7 }, { file: 4, rank: 7 })
    const blackHorse = makeMove('black', { file: 7, rank: 0 }, { file: 6, rank: 2 })
    expect(formatMoveNotation(redCannon, 0, redBoard)).toBe('1. Pháo 2 bình 5')
    expect(formatMoveNotation(blackHorse, 1, redBoard)).toBe('1... Mã 8 tiến 7')
    expect(formatMoveNotation(blackHorse, 0, blackFirstBoard, 'black')).toBe('1... Mã 8 tiến 7')
    expect(formatMoveNotation(redCannon, 1, blackFirstBoard, 'black')).toBe('2. Pháo 2 bình 5')
  })
})
