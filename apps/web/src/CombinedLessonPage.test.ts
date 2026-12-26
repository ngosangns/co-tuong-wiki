import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CombinedNextStepsRequest, CombinedStepMoveWindow, Lesson } from './api/types'
import type { LessonMove } from './core/xiangqi'
import { deferred, evaluationFixture, evaluationPliesFixture, flushPromises, makeMove } from './test/fixtures'

vi.mock('./api/client', () => ({
  fetchCategories: vi.fn(),
  fetchLessons: vi.fn(),
  fetchLesson: vi.fn(),
  fetchCombinedLesson: vi.fn(),
  fetchCombinedNextSteps: vi.fn(),
  analyzePosition: vi.fn(),
  evaluateLine: vi.fn(),
  fetchOpeningBook: vi.fn(),
}))

import {
  analyzePosition,
  evaluateLine,
  fetchCombinedLesson,
  fetchCombinedNextSteps,
  fetchOpeningBook,
} from './api/client'
import CombinedLessonPage from './components/CombinedLessonPage.vue'

const mockOverview = vi.mocked(fetchCombinedLesson)
const mockNextSteps = vi.mocked(fetchCombinedNextSteps)
const mockEvaluateLine = vi.mocked(evaluateLine)
const mockAnalyze = vi.mocked(analyzePosition)
const mockOpening = vi.mocked(fetchOpeningBook)

const DEFAULT_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1'
const CUSTOM_FEN = '4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1'

const movesA: LessonMove[] = [
  makeMove('a1', { comment: 'a1 comment' }),
  makeMove('a2', {
    side: 'black',
    from: { file: 7, rank: 0 },
    to: { file: 6, rank: 2 },
    comment: 'a2 comment',
  }),
  makeMove('a3', { from: { file: 7, rank: 9 }, to: { file: 6, rank: 7 }, comment: 'a3 comment' }),
]
const movesB: LessonMove[] = [
  makeMove('b1', { comment: 'b1 comment' }),
  makeMove('b2', {
    side: 'black',
    from: { file: 1, rank: 0 },
    to: { file: 2, rank: 2 },
    comment: 'b2 comment',
  }),
]
const movesC: LessonMove[] = [
  makeMove('c1', { from: { file: 4, rank: 9 }, to: { file: 4, rank: 8 }, comment: 'c1 comment' }),
]

function sameStep(left: LessonMove, right: LessonMove) {
  return (
    left.side === right.side &&
    left.from.file === right.from.file &&
    left.from.rank === right.from.rank &&
    left.to.file === right.to.file &&
    left.to.rank === right.to.rank
  )
}

function overview(): Lesson {
  return {
    id: 'combined',
    title: 'Combined lesson',
    category: 'Tổng hợp',
    difficulty: 'Tất cả',
    initialFen: DEFAULT_FEN,
    lines: [
      {
        id: 'line-a',
        title: 'Line A',
        initialFen: DEFAULT_FEN,
        phase: 'opening',
        pieceCount: 32,
        moveCount: 3,
      },
      { id: 'line-b', title: 'Line B', phase: 'opening', pieceCount: 32, moveCount: 2 },
      {
        id: 'line-c',
        title: 'Line C',
        initialFen: CUSTOM_FEN,
        phase: 'endgame',
        pieceCount: 2,
        moveCount: 1,
      },
    ],
    choice: { prompt: '', options: [] },
  }
}

function windowFor(request: CombinedNextStepsRequest): CombinedStepMoveWindow {
  const phase = request.phase
  const limit = request.limit ?? 1
  let candidates: Array<{ id: string; moves: LessonMove[] }>
  if (phase === 'endgame') {
    if (request.initialFen !== CUSTOM_FEN) candidates = []
    else candidates = [{ id: 'line-c', moves: movesC }]
  } else {
    candidates = [
      { id: 'line-a', moves: movesA },
      { id: 'line-b', moves: movesB },
    ]
    if (request.initialFen !== DEFAULT_FEN) candidates = []
  }
  const prefix = request.prefix ?? []
  const lines = candidates
    .filter((line) => prefix.every((move, index) => line.moves[index] && sameStep(line.moves[index], move)))
    .map((line) => ({
      lineId: line.id,
      phase,
      pieceCount: line.id === 'line-c' ? 2 : 32,
      from: request.from,
      moves: line.moves.slice(request.from, request.from + limit),
      totalMoves: line.moves.length,
    }))
  return { from: request.from, limit, lines }
}

describe('CombinedLessonPage', () => {
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    mockOverview.mockReset().mockResolvedValue(overview())
    mockNextSteps.mockReset().mockImplementation(async (request) => windowFor(request))
    mockEvaluateLine.mockReset().mockResolvedValue(evaluationPliesFixture())
    mockAnalyze.mockReset().mockResolvedValue(evaluationFixture())
    mockOpening.mockReset().mockResolvedValue({ available: false, fen: 'fen', visits: 0, moves: [] })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  async function mountCombined() {
    wrapper = mount(CombinedLessonPage, { attachTo: document.body })
    await flushPromises()
    await flushPromises()
    await nextTick()
    return wrapper
  }

  it('shows loading, renders overview metadata, phase tabs, board, graph and evaluation', async () => {
    const pending = deferred<Lesson>()
    mockOverview.mockReturnValueOnce(pending.promise)
    wrapper = mount(CombinedLessonPage, { attachTo: document.body })
    expect(wrapper.text()).toContain('Đang tải lesson tổng hợp...')
    pending.resolve(overview())
    await flushPromises()
    await flushPromises()
    await nextTick()

    expect(wrapper.text()).not.toContain('Đang tải lesson tổng hợp...')
    expect(wrapper.find('.combined-mobile-header h2').text()).toBe('Combined lesson')
    const tabs = wrapper.findAll('.combined-graph-tab')
    expect(tabs.map((tab) => tab.text())).toEqual([
      expect.stringContaining('Khai cuộc'),
      expect.stringContaining('Tàn cuộc'),
    ])
    expect(tabs[0].attributes('aria-selected')).toBe('true')
    expect(wrapper.find('.combined-board').exists()).toBe(true)
    expect(wrapper.find('.tree-graph-svg').exists()).toBe(true)
    expect(wrapper.find('.combined-board').findAll('.preview-arrow')).toHaveLength(1)
    const firstRequest = mockNextSteps.mock.calls[0][0]
    expect(firstRequest).toMatchObject({
      phase: 'opening',
      initialFen: DEFAULT_FEN,
      from: 0,
      limit: 1,
      prefix: [],
    })

    const stepButtons = wrapper.findAll('.combined-step-controls')
    expect(stepButtons.length).toBeGreaterThan(0)
    const next = stepButtons[0].findAll('button')[1]
    const previous = stepButtons[0].findAll('button')[0]
    expect(previous.attributes('disabled')).toBeDefined()
    expect(next.attributes('disabled')).toBeUndefined()
  })

  it('steps forward, branches via preview arrows and steps back to the start', async () => {
    const page = await mountCombined()
    const controls = () => page.findAll('.combined-step-controls')[0]
    const next = () => controls().findAll('button')[1]
    const previous = () => controls().findAll('button')[0]

    await next().trigger('click')
    await flushPromises()
    await nextTick()
    expect(
      mockNextSteps.mock.calls.some(([request]) => request.from === 1 && request.prefix?.length === 1),
    ).toBe(true)
    expect(page.find('.combined-board').findAll('.preview-arrow')).toHaveLength(2)
    expect(page.find('.board-move-comment').text()).toContain('a1 comment')
    expect(previous().attributes('disabled')).toBeUndefined()
    // Two different continuations disable the single "next" button.
    expect(next().attributes('disabled')).toBeDefined()

    // Preview targets correspond to a2 and b2; pick branch b (second).
    const targets = page.find('.combined-board').findAll('.preview-source-slot')
    expect(targets).toHaveLength(2)
    await targets[1].trigger('click')
    await flushPromises()
    await nextTick()
    expect(page.find('.board-move-comment').text()).toContain('b2 comment')
    expect(page.findAll('.move-breadcrumb-button')).toHaveLength(3)

    await previous().trigger('click')
    await nextTick()
    expect(page.find('.board-move-comment').text()).toContain('b1 comment')
    await previous().trigger('click')
    await nextTick()
    expect(page.find('.board-move-comment').exists()).toBe(false)
    expect(previous().attributes('disabled')).toBeDefined()
  })

  it('switches phases via the tabs and loads the endgame node', async () => {
    const page = await mountCombined()
    const endgameTab = page.findAll('.combined-graph-tab')[1]
    await endgameTab.trigger('click')
    await flushPromises()
    await nextTick()
    expect(mockNextSteps.mock.calls.some(([request]) => request.phase === 'endgame')).toBe(true)
    expect(page.findAll('.combined-graph-tab')[1].attributes('aria-selected')).toBe('true')
    expect(page.find('.board-move-comment').exists()).toBe(false)
    const next = page.findAll('.combined-step-controls')[0].findAll('button')[1]
    expect(next.attributes('disabled')).toBeUndefined()
    await next.trigger('click')
    await flushPromises()
    await nextTick()
    expect(page.find('.board-move-comment').text()).toContain('c1 comment')
    expect(page.find('.combined-graph').text()).toContain('Tàn cuộc')
  })

  it('reports overview errors and empty phase state', async () => {
    mockOverview.mockRejectedValueOnce(new Error('overview failed'))
    const failed = mount(CombinedLessonPage, { attachTo: document.body })
    await flushPromises()
    await flushPromises()
    expect(failed.text()).toContain('overview failed')
    expect(failed.text()).not.toContain('Đang tải lesson tổng hợp...')
    failed.unmount()

    mockOverview.mockRejectedValueOnce('raw overview failure')
    wrapper = mount(CombinedLessonPage, { attachTo: document.body })
    await flushPromises()
    await flushPromises()
    expect(wrapper.text()).toContain('Không thể tải lesson tổng hợp.')
  })

  it('shows next-steps errors and ignores late errors from a previous node', async () => {
    const opening = deferred<CombinedStepMoveWindow>()
    const endgame = deferred<CombinedStepMoveWindow>()
    mockNextSteps.mockReset()
    mockNextSteps.mockReturnValueOnce(opening.promise)
    mockNextSteps.mockReturnValueOnce(endgame.promise)
    const page = await mountCombined()
    // Opening request is still pending, so the next button is disabled.
    expect(
      page.findAll('.combined-step-controls')[0].findAll('button')[1].attributes('disabled'),
    ).toBeDefined()

    await page.findAll('.combined-graph-tab')[1].trigger('click')
    await nextTick()
    expect(mockNextSteps).toHaveBeenCalledTimes(2)
    endgame.resolve({
      from: 0,
      limit: 1,
      lines: [{ lineId: 'line-c', phase: 'endgame', pieceCount: 2, from: 0, moves: movesC, totalMoves: 1 }],
    })
    await flushPromises()
    await nextTick()
    expect(page.text()).not.toContain('steps failed')

    opening.reject(new Error('stale opening failure'))
    await flushPromises()
    expect(page.find('.app-status').exists()).toBe(false)
    expect(page.text()).not.toContain('stale opening failure')

    // Current-node failure is shown with a fallback message for non-Error values.
    const failing = deferred<CombinedStepMoveWindow>()
    mockNextSteps.mockImplementation(async (request) => windowFor(request))
    mockNextSteps.mockReturnValueOnce(failing.promise)
    const second = mount(CombinedLessonPage, { attachTo: document.body })
    await flushPromises()
    await flushPromises()
    await nextTick()
    failing.reject('raw steps failure')
    await flushPromises()
    await nextTick()
    expect(second.find('.app-status').text()).toBe('Không thể tải nước tiếp theo.')
    second.unmount()
  })

  it('ignores a late opening window after the user moved to the endgame phase', async () => {
    const opening = deferred<CombinedStepMoveWindow>()
    mockNextSteps.mockReset()
    mockNextSteps.mockReturnValueOnce(opening.promise)
    mockNextSteps.mockImplementation(async (request) => windowFor(request))
    const page = await mountCombined()
    await page.findAll('.combined-graph-tab')[1].trigger('click')
    await flushPromises()
    await nextTick()
    expect(page.findAll('.combined-graph-tab')[1].attributes('aria-selected')).toBe('true')
    const next = page.findAll('.combined-step-controls')[0].findAll('button')[1]
    expect(next.attributes('disabled')).toBeUndefined()

    opening.resolve(windowFor({ phase: 'opening', initialFen: DEFAULT_FEN, from: 0, limit: 1, prefix: [] }))
    await flushPromises()
    await nextTick()
    expect(page.findAll('.combined-graph-tab')[1].attributes('aria-selected')).toBe('true')
    expect(page.find('.board-move-comment').exists()).toBe(false)
    expect(next.attributes('disabled')).toBeUndefined()
  })

  it('keeps the loading state until the current node fetch finishes', async () => {
    const pending = deferred<CombinedStepMoveWindow>()
    mockNextSteps.mockReset().mockReturnValueOnce(pending.promise)
    wrapper = mount(CombinedLessonPage, { attachTo: document.body })
    await flushPromises()
    await nextTick()
    expect(wrapper.text()).toContain('Đang tải lesson tổng hợp...')
    pending.resolve(windowFor({ phase: 'opening', initialFen: DEFAULT_FEN, from: 0, limit: 1, prefix: [] }))
    await flushPromises()
    await flushPromises()
    await nextTick()
    expect(wrapper.text()).not.toContain('Đang tải lesson tổng hợp...')
    expect(wrapper.find('.combined-board').findAll('.preview-arrow')).toHaveLength(1)
  })
})
