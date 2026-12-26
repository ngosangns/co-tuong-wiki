import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { LessonLine } from '../api/types'
import type { BoardState, Coordinate, LessonMove, Side } from '../core/xiangqi'
import { applyMove, initialBoard, pieceAt, replayMoves } from '../core/xiangqi'
import { boardFromXiangqiFen } from '../engine/fen'
import {
  buildActiveNodeId,
  buildGraphPaths,
  buildMoveTrie,
  findActivePath,
  formatMoveNotation,
  formatParsedMoveNotation,
  lineInitialFen,
  lineMoves,
  moveSignature,
  serializeTrie,
  startKeyForFen,
  startNodeIdForLine,
  type SerializedTrieNode,
} from '../composables/useMoveTrie'
import { lineStartKey, nextMoveTargetsForActiveNode, nextMovesForActiveNode } from '../core/movePreview'

const squareArb = fc.record({
  file: fc.integer({ min: 0, max: 8 }),
  rank: fc.integer({ min: 0, max: 9 }),
})

interface Op {
  pick: number
  to: Coordinate
}
const opArb: fc.Arbitrary<Op> = fc.record({ pick: fc.nat({ max: 1000 }), to: squareArb })

function walk(ops: Op[], start: BoardState = initialBoard): LessonMove[] {
  let board = start
  const moves: LessonMove[] = []
  for (const op of ops) {
    if (!board.length) break
    const piece = board[op.pick % board.length]
    const move: LessonMove = {
      id: `m-${moves.length}-${piece.id}`,
      side: piece.side,
      from: { ...piece.position },
      to: { ...op.to },
      comment: '',
    }
    moves.push(move)
    board = applyMove(board, move)
  }
  return moves
}

function makeLines(
  prefixOps: Op[],
  lineOps: Op[][],
  cuts: number[],
  fens: Array<string | undefined>,
): LessonLine[] {
  return lineOps.map((ops, index) => {
    const cut = Math.min(cuts[index], prefixOps.length)
    const start: BoardState = fens[index] ? boardFromXiangqiFen(fens[index]!) : initialBoard
    const combined = [...prefixOps.slice(0, cut), ...ops]
    return {
      id: `line-${index}`,
      title: `Line ${index}`,
      initialFen: fens[index],
      moves: walk(combined, start),
    }
  })
}

const randomLinesArb = fc
  .record({
    prefix: fc.array(opArb, { maxLength: 4 }),
    tails: fc.array(fc.array(opArb, { maxLength: 3 }), { minLength: 1, maxLength: 4 }),
    cuts: fc.array(fc.nat({ max: 4 }), { minLength: 1, maxLength: 4 }),
    customFen: fc.boolean(),
  })
  .map(({ prefix, tails, cuts, customFen }) => {
    const fens = tails.map((_, index) =>
      customFen && index % 2 === 1 ? '4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1' : undefined,
    )
    return makeLines(prefix, tails, cuts, fens)
  })

function referenceTargets(input: {
  lines: LessonLine[]
  activeLine?: LessonLine
  activeMoveIndex: number
  lessonInitialFen?: string
}) {
  const activeLine = input.activeLine
  if (!activeLine) return []
  const activeStartKey = lineStartKey(activeLine, input.lessonInitialFen)
  const activeMoves = activeLine.moves ?? []
  const prefix = activeMoves.slice(0, input.activeMoveIndex)
  const result: Array<{ signature: string; lineId: string; move: LessonMove }> = []
  for (const line of input.lines) {
    if (lineStartKey(line, input.lessonInitialFen) !== activeStartKey) continue
    const moves = line.moves ?? []
    let matchesPrefix = true
    for (let i = 0; i < prefix.length; i += 1) {
      const candidate = moves[i]
      if (!candidate || moveSignature(candidate) !== moveSignature(prefix[i])) {
        matchesPrefix = false
        break
      }
    }
    if (!matchesPrefix) continue
    const next = moves[input.activeMoveIndex]
    if (!next) continue
    const signature = moveSignature(next)
    const existing = result.find((item) => item.signature === signature)
    if (!existing) {
      result.push({ signature, lineId: line.id, move: next })
    } else if (line.id === activeLine.id) {
      existing.lineId = line.id
      existing.move = next
    }
  }
  return result
}

describe('next move previews (property against a reference scan)', () => {
  it('matches the reference for every active line and ply', () => {
    fc.assert(
      fc.property(
        randomLinesArb,
        fc.constantFrom<Side>('red', 'black'),
        fc.nat({ max: 30 }),
        (lines, side, rawIndex) => {
          const lessonInitialFen = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1'
          const activeLine = lines[rawIndex % lines.length]
          const activeMoveIndex = (rawIndex * 7) % ((activeLine.moves?.length ?? 0) + 1)
          const expected = referenceTargets({ lines, activeLine, activeMoveIndex, lessonInitialFen })
          const targets = nextMoveTargetsForActiveNode({
            lines,
            activeLine,
            activeMoveIndex,
            lessonInitialFen,
          })
          expect(targets.map((target) => target.lineId)).toEqual(expected.map((item) => item.lineId))
          expect(targets.map((target) => moveSignature(target.move))).toEqual(
            expected.map((item) => item.signature),
          )
          expect(nextMovesForActiveNode({ lines, activeLine, activeMoveIndex, lessonInitialFen })).toEqual(
            expected.map((item) => item.move),
          )
          expect(new Set(targets.map((target) => moveSignature(target.move))).size).toBe(targets.length)
          expect(lines.length).toBeGreaterThan(0)
          expect(side).toMatch(/red|black/)
        },
      ),
      { numRuns: 150 },
    )
  })

  it('returns no targets when the active line is missing or at the end', () => {
    const line: LessonLine = {
      id: 'a',
      title: 'A',
      moves: [walk([{ pick: 0, to: { file: 0, rank: 8 } }])[0]],
    }
    expect(nextMoveTargetsForActiveNode({ lines: [line], activeMoveIndex: 0 })).toEqual([])
    expect(nextMoveTargetsForActiveNode({ lines: [line], activeLine: line, activeMoveIndex: 1 })).toEqual([])
    const emptyLine = { ...line, moves: [] }
    expect(
      nextMoveTargetsForActiveNode({ lines: [emptyLine], activeLine: emptyLine, activeMoveIndex: 0 }),
    ).toEqual([])
  })

  it('lineStartKey falls back to lesson and standard keys', () => {
    const line: LessonLine = { id: 'x', title: 'X' }
    expect(lineStartKey(line)).toBe('standard')
    expect(lineStartKey(line, '  custom  ')).toBe('custom')
    expect(lineStartKey({ ...line, initialFen: ' own ' }, 'custom')).toBe('own')
  })
})

describe('move trie (property against a reference trie)', () => {
  it('shares prefixes, covers every line prefix and matches a reference structure', () => {
    fc.assert(
      fc.property(randomLinesArb, (lines) => {
        const lessonInitialFen = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR b - - 0 1'
        const { startGroups, totalMoves } = buildMoveTrie(lines, lessonInitialFen)
        const expectedTotal = lines.reduce((sum, line) => sum + lineMoves(line).length, 0)
        expect(totalMoves).toBe(expectedTotal)

        const serialized = serializeTrie(startGroups)
        const nodesById = new Map<string, SerializedTrieNode>()
        const collect = (node: SerializedTrieNode) => {
          expect(nodesById.has(node.id)).toBe(false)
          nodesById.set(node.id, node)
          node.children.forEach(collect)
        }
        serialized.forEach(collect)

        // start groups are keyed by effective initial FEN
        const expectedStartKeys = new Set(
          lines.map((line) => startKeyForFen(lineInitialFen(line, lessonInitialFen))),
        )
        expect(serialized.length).toBe(expectedStartKeys.size)
        for (const line of lines) {
          const rootId = startNodeIdForLine(line, lessonInitialFen)
          expect(nodesById.has(rootId)).toBe(true)
          const moves = lineMoves(line)
          const root = nodesById.get(rootId)!
          expect(root.lineIds).toContain(line.id)
          expect(root.nodeKind).toBe('start')

          // walk every prefix and verify the node id, shared line ids and boardBefore
          const startFen = lineInitialFen(line, lessonInitialFen)
          let board: BoardState = startFen ? boardFromXiangqiFen(startFen) : initialBoard
          let parentId = rootId
          for (let index = 0; index < moves.length; index += 1) {
            const move = moves[index]
            const activeId = buildActiveNodeId(lines, line.id, index + 1, lessonInitialFen)
            expect(activeId).toBe(`${parentId}/move:${encodeURIComponent(moveSignature(move))}`)
            const node = nodesById.get(activeId)
            expect(node, `node for ${line.id} ply ${index + 1}`).toBeDefined()
            expect(node?.lineIds).toContain(line.id)
            expect(node?.move).toEqual(move)
            expect(node?.moveIndex).toBe(index)
            expect(node?.boardBefore).toEqual(board)
            expect(node?.nodeKind).toBe('move')
            const boardBeforeMove = board
            board = applyMove(board, move)
            expect(node?.shortLabel).toBe(formatParsedMoveNotation(move, boardBeforeMove))
            const firstSide = moves[0].side
            expect(node?.longLabel).toContain(formatMoveNotation(move, index, boardBeforeMove, firstSide))
            if ((node?.lineIds.length ?? 0) > 1) {
              expect(node?.longLabel).toContain(` · ${node?.lineIds.length} biến`)
            }
            parentId = activeId
          }
          // a ply beyond the line clamps to the last node
          expect(buildActiveNodeId(lines, line.id, moves.length + 1, lessonInitialFen)).toBe(
            buildActiveNodeId(lines, line.id, moves.length, lessonInitialFen),
          )
          expect(buildActiveNodeId(lines, line.id, 0, lessonInitialFen)).toBe(rootId)
        }

        // reference: each line's paths share nodes exactly when start key and signatures match
        const reference = new Map<string, { ids: Set<string>; children: number }>()
        for (const line of lines) {
          const startKey = startKeyForFen(lineInitialFen(line, lessonInitialFen))
          const startId = `start:${encodeURIComponent(startKey)}`
          const rootEntry = reference.get(startId) ?? { ids: new Set<string>(), children: 0 }
          rootEntry.ids.add(line.id)
          reference.set(startId, rootEntry)
          let parentId = startId
          for (const move of lineMoves(line)) {
            const nodeId = `${parentId}/move:${encodeURIComponent(moveSignature(move))}`
            const entry = reference.get(nodeId) ?? { ids: new Set<string>(), children: 0 }
            entry.ids.add(line.id)
            reference.set(nodeId, entry)
            parentId = nodeId
          }
        }
        expect(nodesById.size).toBe(reference.size)
        for (const [id, entry] of reference) {
          const node = nodesById.get(id)
          expect(node, `reference node ${id}`).toBeDefined()
          expect(new Set(node?.lineIds)).toEqual(entry.ids)
        }
      }),
      { numRuns: 100 },
    )
  })

  it('separates lines with different initial FEN and keeps standard roots merged', () => {
    const move = walk([{ pick: 0, to: { file: 0, rank: 8 } }])[0]
    const standardA: LessonLine = { id: 'a', title: 'A', moves: [move] }
    const standardB: LessonLine = { id: 'b', title: 'B', moves: [move] }
    const custom: LessonLine = {
      id: 'c',
      title: 'C',
      initialFen: '4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1',
      moves: [move],
    }
    const { startGroups } = buildMoveTrie([standardA, standardB, custom])
    expect(startGroups.size).toBe(2)
    const standardGroup = [...startGroups.entries()].find(([key]) => key === 'standard')?.[1]
    expect(standardGroup?.root.lineIds).toEqual(new Set(['a', 'b']))
    const serialized = serializeTrie(startGroups)
    const standardRoot = serialized.find((node) => node.id === 'start:standard')
    expect(standardRoot?.longLabel).toBe('Vị trí chuẩn · 2 biến')
    const fenRoot = serialized.find((node) => node.id !== 'start:standard')
    expect(fenRoot?.longLabel).toBe('Vị trí FEN · 1 biến')
    expect(fenRoot?.shortLabel).toBe('FEN')
    expect(standardRoot?.shortLabel).toBe('Bắt đầu')
  })

  it('buildGraphPaths falls back to the previous board when a move cannot replay', () => {
    const good = walk([{ pick: 0, to: { file: 0, rank: 8 } }])[0]
    const broken: LessonMove = {
      id: 'broken',
      side: 'red',
      from: { file: 8, rank: 0 },
      to: { file: 8, rank: 1 },
      comment: '',
    }
    const lines: LessonLine[] = [{ id: 'x', title: 'X', moves: [good, broken] }]
    const paths = buildGraphPaths(lines)
    expect(paths[0][0].boardBefore).toEqual(initialBoard)
    expect(paths[0][1].boardBefore).toEqual(applyMove(initialBoard, good))
    expect(paths[0].map((node) => node.move.id)).toEqual([good.id, broken.id])
  })

  it('findActivePath returns the prefix for the active line and null for unknown lines', () => {
    const move = walk([{ pick: 0, to: { file: 0, rank: 8 } }])[0]
    const line: LessonLine = { id: 'a', title: 'A', moves: [move] }
    const paths = buildGraphPaths([line])
    expect(findActivePath(paths, 'a', 0)).toEqual([])
    expect(findActivePath(paths, 'a', 1)).toHaveLength(1)
    expect(findActivePath(paths, 'missing', 1)).toBeNull()
  })

  it('formatParsedMoveNotation falls back for a missing piece and formatMoveNotation uses the first side', () => {
    const line: LessonLine = {
      id: 'a',
      title: 'A',
      moves: [
        {
          id: 'black-first',
          side: 'black',
          from: { file: 0, rank: 3 },
          to: { file: 0, rank: 4 },
          comment: '',
        },
      ],
    }
    const paths = buildGraphPaths([line])
    const node = paths[0][0]
    expect(formatParsedMoveNotation(node.move, null)).toBe('(0,3)→(0,4)')
    expect(formatMoveNotation(node.move, 0, node.boardBefore, 'black')).toBe('1... Tốt 1 tiến 1')
    expect(formatParsedMoveNotation(node.move, node.boardBefore)).toBe('Tốt 1 tiến 1')
    const trie = buildMoveTrie([line])
    const serialized = serializeTrie(trie.startGroups)
    const root = serialized[0]
    expect(root.children[0].longLabel).toBe('1... Tốt 1 tiến 1')
  })

  it('piece identity is stable in boardBefore when moves are replayed', () => {
    const lines = makeLines(
      [{ pick: 1, to: { file: 2, rank: 7 } }],
      [[{ pick: 0, to: { file: 0, rank: 8 } }]],
      [1],
      [undefined],
    )
    const paths = buildGraphPaths(lines)
    expect(paths[0][1].boardBefore).toEqual(
      replayMoves(
        initialBoard,
        paths[0].slice(0, 1).map((node) => node.move),
      ),
    )
    expect(pieceAt(paths[0][1].boardBefore!, { file: 2, rank: 7 })?.id).toBe('bh1')
    expect(pieceAt(paths[0][1].boardBefore!, { file: 2, rank: 7 })?.side).toBe('black')
  })
})
