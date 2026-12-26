import fc from 'fast-check'
import { ref } from 'vue'
import { describe, expect, it } from 'vitest'
import type { Lesson, LessonChoice, LessonLine } from '../api/types'
import { applyMove, initialBoard, replayMoves, type LessonMove } from '../core/xiangqi'
import { useLessonPlayer } from '../composables/useLessonPlayer'

const squareArb = fc.record({ file: fc.integer({ min: 0, max: 8 }), rank: fc.integer({ min: 0, max: 9 }) })
const opArb = fc.record({ pick: fc.nat({ max: 500 }), to: squareArb })

function walk(ops: Array<{ pick: number; to: { file: number; rank: number } }>): LessonMove[] {
  let board = initialBoard
  const moves: LessonMove[] = []
  for (const op of ops) {
    const piece = board[op.pick % board.length]
    const move: LessonMove = {
      id: `move-${moves.length}-${piece.id}`,
      side: piece.side,
      from: { ...piece.position },
      to: { ...op.to },
      comment: `comment ${moves.length}`,
    }
    moves.push(move)
    board = applyMove(board, move)
  }
  return moves
}

const lessonArb: fc.Arbitrary<Lesson> = fc
  .array(fc.array(opArb, { maxLength: 5 }), { minLength: 1, maxLength: 4 })
  .chain((lineOps) => {
    const lines: LessonLine[] = lineOps.map((ops, index) => ({
      id: `line-${index}`,
      title: `Line ${index}`,
      moves: walk(ops),
    }))
    const allMoveIds = lines.flatMap((line) => (line.moves ?? []).map((move) => move.id))
    return fc
      .array(
        fc.record({
          moveId: fc.constantFrom(...allMoveIds, 'missing-move'),
          label: fc.string({ maxLength: 6 }),
          verdict: fc.constantFrom<'correct' | 'danger'>('correct', 'danger'),
          feedback: fc.string({ maxLength: 6 }),
        }),
        { maxLength: 4 },
      )
      .map((optionSeeds) => {
        const seen = new Set<string>()
        const options: LessonChoice['options'] = []
        for (const seed of optionSeeds) {
          if (seen.has(seed.moveId)) continue
          seen.add(seed.moveId)
          options.push({ ...seed, moveId: seed.moveId })
        }
        return {
          id: 'lesson',
          title: 'Lesson',
          category: 'Test',
          difficulty: 'Test',
          lines,
          choice: { prompt: options.length ? 'Choose' : '', options },
        } satisfies Lesson
      })
  })

type Op =
  | { kind: 'next' }
  | { kind: 'previous' }
  | { kind: 'goToMove'; index: number }
  | { kind: 'setLine'; lineId: string }
  | { kind: 'chooseMove'; moveId: string }

function applyReference(
  lesson: Lesson,
  state: { lineId: string; index: number; selected: LessonChoice['options'][number] | null },
  op: Op,
) {
  const activeLine = () => lesson.lines.find((line) => line.id === state.lineId) ?? lesson.lines[0]
  switch (op.kind) {
    case 'next':
      state.index = Math.max(0, Math.min(state.index + 1, (activeLine()?.moves ?? []).length))
      state.selected = null
      break
    case 'previous':
      state.index = Math.max(0, Math.min(state.index - 1, (activeLine()?.moves ?? []).length))
      state.selected = null
      break
    case 'goToMove':
      state.index = Math.max(0, Math.min(op.index, (activeLine()?.moves ?? []).length))
      state.selected = null
      break
    case 'setLine':
      state.lineId = op.lineId
      state.index = Math.min(state.index, (activeLine()?.moves ?? []).length)
      state.selected = null
      break
    case 'chooseMove': {
      const option = lesson.choice.options.find((item) => item.moveId === op.moveId) ?? null
      const matching = lesson.lines.find((line) => line.moves?.some((move) => move.id === op.moveId))
      if (matching) {
        state.lineId = matching.id
        state.index = (matching.moves?.findIndex((move) => move.id === op.moveId) ?? -1) + 1
      }
      state.selected = option
      break
    }
  }
}

function randomOp(lesson: Lesson, choice: number, index: number, movePick: number): Op {
  const kinds: Op['kind'][] = ['next', 'previous', 'goToMove', 'setLine', 'chooseMove']
  const kind = kinds[choice % kinds.length]
  if (kind === 'goToMove') return { kind, index: index % 8 }
  if (kind === 'setLine') return { kind, lineId: lesson.lines[index % lesson.lines.length].id }
  if (kind === 'chooseMove') {
    const ids = [
      ...lesson.choice.options.map((option) => option.moveId),
      ...lesson.lines.flatMap((line) => (line.moves ?? []).map((move) => move.id)),
      'unknown',
    ]
    return { kind, moveId: ids[movePick % ids.length] }
  }
  return { kind }
}

describe('useLessonPlayer state machine (property)', () => {
  it('random next/previous/goto/line/choice operations match a reference model', () => {
    fc.assert(
      fc.property(
        lessonArb,
        fc.array(fc.integer({ min: 0, max: 1_000_000 }), { maxLength: 30 }),
        (lessonSeed, rawOps) => {
          const lesson = JSON.parse(JSON.stringify(lessonSeed)) as Lesson
          const player = useLessonPlayer(() => lesson)
          const reference = {
            lineId: lesson.lines[0]?.id ?? '',
            index: 0,
            selected: null as LessonChoice['options'][number] | null,
          }
          expect(player.activeLineId.value).toBe(reference.lineId)
          expect(player.activeMoveIndex.value).toBe(0)

          for (const raw of rawOps) {
            const op = randomOp(lesson, raw, Math.floor(raw / 7), Math.floor(raw / 13))
            applyReference(lesson, reference, op)
            if (op.kind === 'next') player.next()
            else if (op.kind === 'previous') player.previous()
            else if (op.kind === 'goToMove') player.goToMove(op.index)
            else if (op.kind === 'setLine') player.setLine(op.lineId)
            else player.chooseMove(op.moveId)

            expect(player.activeLineId.value).toBe(reference.lineId)
            expect(player.activeMoveIndex.value).toBe(reference.index)
            expect(player.selectedChoice.value).toEqual(reference.selected)
            const line = lesson.lines.find((item) => item.id === reference.lineId) ?? lesson.lines[0]
            const moves = line?.moves ?? []
            expect(player.activeMoves.value).toEqual(moves)
            expect(player.visibleMoves.value).toEqual(moves.slice(0, reference.index))
            expect(player.currentMove.value).toEqual(moves[reference.index - 1])
            expect(player.board.value).toEqual(replayMoves(initialBoard, moves.slice(0, reference.index)))
            expect(player.board.value.length).toBeLessThanOrEqual(32)
          }
          player.goToMove(-5)
          expect(player.activeMoveIndex.value).toBe(0)
          expect(player.selectedChoice.value).toBeNull()
        },
      ),
      { numRuns: 80 },
    )
  })

  it('resets to the first line and ply 0 when the lesson changes', async () => {
    const first: Lesson = {
      id: 'first',
      title: 'First',
      category: 'Test',
      difficulty: 'Test',
      lines: [
        {
          id: 'first-line',
          title: 'First line',
          moves: walk([
            { pick: 0, to: { file: 0, rank: 8 } },
            { pick: 1, to: { file: 1, rank: 2 } },
          ]),
        },
      ],
      choice: {
        prompt: 'Choose',
        options: [{ moveId: 'move-0-br1', label: 'Xe 9 tiến 1', verdict: 'correct', feedback: 'ok' }],
      },
    }
    const second: Lesson = {
      id: 'other',
      title: 'Other',
      category: 'Test',
      difficulty: 'Test',
      lines: [
        {
          id: 'other-line',
          title: 'Other line',
          moves: walk([{ pick: 0, to: { file: 1, rank: 8 } }]),
        },
      ],
      choice: { prompt: '', options: [] },
    }
    const source = ref(first)
    const player = useLessonPlayer(source)
    player.next()
    player.goToMove(1)
    player.chooseMove('move-0-br1')
    source.value = second
    await Promise.resolve()
    expect(player.activeLineId.value).toBe('other-line')
    expect(player.activeMoveIndex.value).toBe(0)
    expect(player.selectedChoice.value).toBeNull()
  })
})
