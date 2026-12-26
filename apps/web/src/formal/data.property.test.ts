/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { BoardState, Coordinate, LessonMove, Side } from '../core/xiangqi'
import { applyMove, pieceAt, sameSquare } from '../core/xiangqi'
import { boardFromXiangqiFen } from '../engine/fen'
import { formatParsedMoveNotation } from '../composables/useMoveTrie'

interface RawMove extends LessonMove {
  side: Side
  from: Coordinate
  to: Coordinate
}

interface RawLine {
  id: string
  title: string
  initialFen?: string
  moves?: RawMove[]
}

interface RawLesson {
  id: string
  title: string
  category: string
  difficulty: string
  initialFen?: string
  lines: RawLine[]
}

interface RawBookEntry {
  moves: Array<{
    move: string
    notation: string
    name: string
    frequency: number
    popularity: number
  }>
  visits: number
}

interface RawBook {
  version: number
  depth: number
  positions: Record<string, RawBookEntry>
}

function readJson<T>(relativePath: string): T {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
  return JSON.parse(readFileSync(resolve(root, relativePath), 'utf-8')) as T
}

const STANDARD_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1'

function assertFenTurnMatchesFirstMove(label: string, initialFen: string | undefined, moves: RawMove[]) {
  const fen = (initialFen ?? '').trim() || STANDARD_FEN
  const turn = fen.split(/\s+/)[1]
  expect(turn, `${label} FEN turn`).toMatch(/^[wb]$/)
  expect(moves[0].side, `${label} first move side vs FEN turn`).toBe(turn === 'w' ? 'red' : 'black')
}

function replayLine(lesson: RawLesson, line: RawLine): { finalBoard: BoardState; captures: number } {
  const fen = (line.initialFen ?? lesson.initialFen ?? '').trim()
  const board = fen
    ? boardFromXiangqiFen(fen)
    : boardFromXiangqiFen('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1')
  let current = board
  let captures = 0
  for (const move of line.moves ?? []) {
    const moving = pieceAt(current, move.from)
    expect(moving, `${lesson.id}/${line.id} move ${move.id} source`).toBeDefined()
    expect(moving?.side, `${lesson.id}/${line.id} move ${move.id} side`).toBe(move.side)
    const target = pieceAt(current, move.to)
    if (target && !sameSquare(target.position, move.from)) captures += 1
    current = applyMove(current, move)
  }
  return { finalBoard: current, captures }
}

describe('lesson catalog data integrity', () => {
  const lessons = readJson<RawLesson[]>('apps/api/data/lessons/lessons.json')

  it('every lesson and line id is unique and every move replays on a piece of its side', () => {
    const lessonIds = new Set<string>()
    const lineIds = new Set<string>()
    let lines = 0
    let moves = 0
    let emptyLines = 0
    for (const lesson of lessons) {
      expect(lessonIds.has(lesson.id)).toBe(false)
      lessonIds.add(lesson.id)
      expect(lesson.lines.length).toBeGreaterThan(0)
      for (const line of lesson.lines) {
        lines += 1
        expect(lineIds.has(line.id)).toBe(false)
        lineIds.add(line.id)
        const lineMoves = line.moves ?? []
        if (!lineMoves.length) {
          emptyLines += 1
          continue
        }
        moves += lineMoves.length
        const moveIds = new Set<string>()
        for (const move of lineMoves) {
          expect(moveIds.has(move.id)).toBe(false)
          moveIds.add(move.id)
        }
        for (let index = 1; index < lineMoves.length; index += 1) {
          expect(lineMoves[index].side).not.toBe(lineMoves[index - 1].side)
        }
        assertFenTurnMatchesFirstMove(
          `${lesson.id}/${line.id}`,
          line.initialFen ?? lesson.initialFen,
          lineMoves,
        )
        const { finalBoard, captures } = replayLine(lesson, line)
        expect(finalBoard.length).toBeGreaterThanOrEqual(2)
        expect(captures).toBeLessThanOrEqual(lineMoves.length)
      }
    }
    expect(lessons.length).toBe(6261)
    expect(lines).toBe(6281)
    expect(emptyLines).toBe(5450)
    expect(moves).toBe(35183)
  })

  it('the combined lesson artifact preserves every playable move with unique generated ids', () => {
    const combined = readJson<RawLesson>('apps/api/data/lessons/combined-lesson.json')
    const playableLines = lessons.flatMap((lesson) =>
      (lesson.lines ?? []).filter((line) => line.moves?.length),
    )
    const sourceMoves = playableLines.reduce((sum, line) => sum + (line.moves?.length ?? 0), 0)
    expect(combined.lines).toHaveLength(playableLines.length)
    expect(combined.lines.reduce((sum, line) => sum + (line.moves?.length ?? 0), 0)).toBe(sourceMoves)

    const lineIds = new Set<string>()
    const moveIds = new Set<string>()
    for (const line of combined.lines) {
      expect(lineIds.has(line.id)).toBe(false)
      lineIds.add(line.id)
      expect(line.moves?.length).toBeGreaterThan(0)
      assertFenTurnMatchesFirstMove(`combined/${line.id}`, line.initialFen, line.moves ?? [])
      for (const move of line.moves ?? []) {
        expect(moveIds.has(move.id)).toBe(false)
        moveIds.add(move.id)
      }
    }
  })
})

describe('opening book data integrity and notation agreement', () => {
  const book = readJson<RawBook>('apps/api/data/book/opening-book.json')

  it('frequencies, visits, popularity and ordering are consistent in every position', () => {
    expect(book.version).toBe(1)
    expect(book.depth).toBe(8)
    const positions = Object.entries(book.positions)
    expect(positions.length).toBe(2605)
    let edges = 0
    for (const [fen, entry] of positions) {
      expect(entry.moves.length).toBeGreaterThan(0)
      expect(entry.visits).toBeGreaterThanOrEqual(entry.moves.length)
      const sum = entry.moves.reduce((total, move) => total + move.frequency, 0)
      expect(sum).toBe(entry.visits)
      edges += entry.moves.length
      for (const move of entry.moves) {
        expect(move.frequency).toBeGreaterThanOrEqual(1)
        expect(move.popularity).toBeCloseTo(move.frequency / entry.visits, 4)
        expect(move.popularity).toBeGreaterThanOrEqual(0)
        expect(move.popularity).toBeLessThanOrEqual(1)
      }
      const sorted = [...entry.moves].sort(
        (left, right) =>
          right.frequency - left.frequency ||
          (left.notation < right.notation ? -1 : left.notation > right.notation ? 1 : 0),
      )
      expect(entry.moves.map((move) => move.move)).toEqual(sorted.map((move) => move.move))
      expect(() => boardFromXiangqiFen(fen)).not.toThrow()
    }
    expect(edges).toBe(2711)
  })

  it('every stored notation equals the frontend formatter output for that position', () => {
    let mismatches: string[] = []
    for (const [fen, entry] of Object.entries(book.positions)) {
      const board = boardFromXiangqiFen(fen)
      const side: Side = fen.split(' ')[1] === 'b' ? 'black' : 'red'
      for (const entryMove of entry.moves) {
        const [fromPart, toPart] = entryMove.move.split('->')
        const [fromFile, fromRank] = fromPart.split(',').map(Number)
        const [toFile, toRank] = toPart.split(',').map(Number)
        const move: LessonMove = {
          id: entryMove.move,
          side,
          from: { file: fromFile, rank: fromRank },
          to: { file: toFile, rank: toRank },
          comment: '',
        }
        const expected = formatParsedMoveNotation(move, board)
        if (entryMove.notation !== expected) {
          if (mismatches.length < 5) {
            mismatches.push(`${fen} ${entryMove.move}: book=${entryMove.notation} code=${expected}`)
          } else mismatches.push(entryMove.move)
        }
      }
    }
    expect(mismatches).toEqual([])
  })
})
