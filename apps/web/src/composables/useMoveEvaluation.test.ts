import { computed, effectScope, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LessonMove } from '../core/xiangqi'
import { initialBoard } from '../core/xiangqi'
import { boardToXiangqiFen } from '../engine/fen'
import type { EngineEvaluation } from '../engine/types'

vi.mock('../api/client', () => ({
  analyzePosition: vi.fn(),
}))

import { analyzePosition } from '../api/client'
import { useMoveEvaluation } from './useMoveEvaluation'

const mockAnalyze = vi.mocked(analyzePosition)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeMove(
  id: string,
  side: 'red' | 'black',
  fromFile = 7,
  fromRank = 7,
  toFile = 4,
  toRank = 7,
): LessonMove {
  return {
    id,
    side,
    from: { file: fromFile, rank: fromRank },
    to: { file: toFile, rank: toRank },
    comment: '',
  }
}

function makeEvaluation(overrides: Partial<EngineEvaluation> = {}): EngineEvaluation {
  return {
    fen: 'fen',
    sideToMove: 'red',
    score: { cp: 10, perspective: 'red' },
    principalVariation: [],
    depth: 5,
    source: 'uci',
    status: 'ready',
    ...overrides,
  }
}

function makeSource(moves: LessonMove[], index: number) {
  const activeMoves = ref(moves)
  const activeMoveIndex = ref(index)
  const board = computed(() => initialBoard)
  const currentMove = computed(() => activeMoves.value[activeMoveIndex.value - 1])
  return { activeMoves, activeMoveIndex, board, currentMove }
}

describe('useMoveEvaluation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mockAnalyze.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('stays idle when there is no pending move to analyze', () => {
    const scope = effectScope()
    const source = makeSource([], 0)
    const evaluation = scope.run(() => useMoveEvaluation(source))!
    expect(evaluation.status.value).toBe('idle')
    expect(evaluation.evaluation.value).toBeNull()
    expect(evaluation.errorMessage.value).toBe('')
    expect(evaluation.nextMove.value).toBeUndefined()
    expect(evaluation.sideToMove.value).toBe('red')
    expect(evaluation.fen.value).toBe(boardToXiangqiFen(initialBoard, 'red', 1))
    expect(scope.run(() => 1)).toBe(1)
    scope.stop()
  })

  it('infers the side to move from the next move, last move, or empty line', () => {
    const scope = effectScope()
    const moves = [makeMove('m1', 'red'), makeMove('m2', 'black', 1, 0, 2, 2)]
    const atStart = makeSource(moves, 0)
    const first = scope.run(() => useMoveEvaluation(atStart))!
    expect(first.sideToMove.value).toBe('red')
    expect(first.fen.value).toBe(boardToXiangqiFen(initialBoard, 'red', 1))

    atStart.activeMoveIndex.value = 1
    expect(first.sideToMove.value).toBe('black')
    expect(first.fen.value).toBe(boardToXiangqiFen(initialBoard, 'black', 1))

    atStart.activeMoveIndex.value = 2
    expect(first.sideToMove.value).toBe('red')
    expect(first.status.value).toBe('idle')
    expect(first.fen.value).toBe(boardToXiangqiFen(initialBoard, 'red', 2))
    scope.stop()
  })

  it('debounces analysis, reports analyzing, then shows the result', async () => {
    const scope = effectScope()
    const source = makeSource([makeMove('m1', 'red')], 0)
    const evaluation = scope.run(() => useMoveEvaluation(source))!
    const pending = deferred<EngineEvaluation>()
    mockAnalyze.mockReturnValue(pending.promise)

    await vi.advanceTimersByTimeAsync(179)
    expect(mockAnalyze).not.toHaveBeenCalled()
    expect(evaluation.status.value).toBe('idle')

    await vi.advanceTimersByTimeAsync(1)
    expect(mockAnalyze).toHaveBeenCalledTimes(1)
    expect(evaluation.status.value).toBe('analyzing')
    const [request, signal] = mockAnalyze.mock.calls[0]
    expect(request).toEqual({
      fen: boardToXiangqiFen(initialBoard, 'red', 1),
      sideToMove: 'red',
      nextMove: source.activeMoves.value[0],
    })
    expect(signal).toBeInstanceOf(AbortSignal)

    const result = makeEvaluation({ depth: 9 })
    pending.resolve(result)
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.status.value).toBe('ready')
    expect(evaluation.evaluation.value).toEqual(result)
    expect(evaluation.errorMessage.value).toBe('')
    scope.stop()
  })

  it('defaults status to ready when the response omits status', async () => {
    const scope = effectScope()
    const source = makeSource([makeMove('m1', 'red')], 0)
    const evaluation = scope.run(() => useMoveEvaluation(source))!
    mockAnalyze.mockResolvedValue(makeEvaluation({ status: undefined as never }))
    await vi.advanceTimersByTimeAsync(180)
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.status.value).toBe('ready')
    expect(evaluation.evaluation.value).not.toBeNull()
    scope.stop()
  })

  it('reports errors with the response message or a fallback', async () => {
    const scope = effectScope()
    const source = makeSource([makeMove('m1', 'red'), makeMove('m2', 'black', 1, 0, 2, 2)], 0)
    const evaluation = scope.run(() => useMoveEvaluation(source))!
    mockAnalyze.mockRejectedValueOnce(new Error('engine down'))
    await vi.advanceTimersByTimeAsync(180)
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.status.value).toBe('error')
    expect(evaluation.evaluation.value).toBeNull()
    expect(evaluation.errorMessage.value).toBe('engine down')

    mockAnalyze.mockRejectedValueOnce('bad')
    source.activeMoveIndex.value = 1
    await vi.advanceTimersByTimeAsync(180)
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.status.value).toBe('error')
    expect(evaluation.errorMessage.value).toBe('Không thể đánh giá vị trí hiện tại.')
    scope.stop()
  })

  it('resets the debounce when the position changes quickly', async () => {
    const scope = effectScope()
    const moves = [makeMove('m1', 'red'), makeMove('m2', 'black', 1, 0, 2, 2)]
    const source = makeSource(moves, 0)
    const evaluation = scope.run(() => useMoveEvaluation(source))!
    mockAnalyze.mockResolvedValue(makeEvaluation())
    await vi.advanceTimersByTimeAsync(100)
    source.activeMoveIndex.value = 1
    await vi.advanceTimersByTimeAsync(100)
    expect(mockAnalyze).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(80)
    expect(mockAnalyze).toHaveBeenCalledTimes(1)
    expect(mockAnalyze.mock.calls[0][0].sideToMove).toBe('black')
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.status.value).toBe('ready')
    scope.stop()
  })

  it('aborts the in-flight request when the item changes and ignores both late success and late error', async () => {
    const scope = effectScope()
    const moves = [makeMove('m1', 'red'), makeMove('m2', 'black', 1, 0, 2, 2)]
    const source = makeSource(moves, 0)
    const evaluation = scope.run(() => useMoveEvaluation(source))!
    const first = deferred<EngineEvaluation>()
    const second = deferred<EngineEvaluation>()
    mockAnalyze.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    await vi.advanceTimersByTimeAsync(180)
    const firstSignal = mockAnalyze.mock.calls[0][1] as AbortSignal
    expect(firstSignal.aborted).toBe(false)
    source.activeMoveIndex.value = 1
    await nextTick()
    expect(firstSignal.aborted).toBe(true)

    await vi.advanceTimersByTimeAsync(180)
    const resultB = makeEvaluation({ fen: 'fen-b', depth: 11 })
    second.resolve(resultB)
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.status.value).toBe('ready')
    expect(evaluation.evaluation.value).toEqual(resultB)

    first.resolve(makeEvaluation({ fen: 'fen-a', depth: 3 }))
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.evaluation.value).toEqual(resultB)
    expect(evaluation.status.value).toBe('ready')

    // A late rejection from an aborted call is also ignored.
    source.activeMoveIndex.value = 0
    const third = deferred<EngineEvaluation>()
    const fourth = deferred<EngineEvaluation>()
    mockAnalyze.mockReturnValueOnce(third.promise).mockReturnValueOnce(fourth.promise)
    await vi.advanceTimersByTimeAsync(180)
    source.activeMoveIndex.value = 1
    await vi.advanceTimersByTimeAsync(180)
    third.reject(new Error('old failure'))
    fourth.resolve(makeEvaluation({ depth: 4 }))
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.status.value).toBe('ready')
    expect(evaluation.errorMessage.value).toBe('')
    scope.stop()
  })

  it('goes idle and aborts pending work when the end of the line is reached', async () => {
    const scope = effectScope()
    const source = makeSource([makeMove('m1', 'red')], 0)
    const evaluation = scope.run(() => useMoveEvaluation(source))!
    const pending = deferred<EngineEvaluation>()
    mockAnalyze.mockReturnValue(pending.promise)
    await vi.advanceTimersByTimeAsync(180)
    const signal = mockAnalyze.mock.calls[0][1] as AbortSignal
    source.activeMoveIndex.value = 1
    await nextTick()
    expect(signal.aborted).toBe(true)
    await Promise.resolve()
    expect(evaluation.status.value).toBe('idle')
    expect(evaluation.evaluation.value).toBeNull()
    expect(evaluation.errorMessage.value).toBe('')
    pending.resolve(makeEvaluation())
    await Promise.resolve()
    await Promise.resolve()
    expect(evaluation.evaluation.value).toBeNull()
    scope.stop()
  })

  it('clears pending timers when the scope is disposed', async () => {
    const scope = effectScope()
    const source = makeSource([makeMove('m1', 'red')], 0)
    scope.run(() => useMoveEvaluation(source))
    scope.stop()
    await vi.advanceTimersByTimeAsync(500)
    expect(mockAnalyze).not.toHaveBeenCalled()
  })
})
