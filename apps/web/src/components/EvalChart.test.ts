import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LineEvaluationResponse } from '../api/types'
import { boardToXiangqiFen } from '../engine/fen'
import { initialBoard } from '../core/xiangqi'
import { deferred, evaluationPliesFixture, flushPromises, sampleLines } from '../test/fixtures'

vi.mock('../api/client', () => ({
  evaluateLine: vi.fn(),
}))

import { evaluateLine } from '../api/client'
import EvalChart from './EvalChart.vue'

const mockEvaluate = vi.mocked(evaluateLine)

function makeResponse(overrides: Partial<LineEvaluationResponse> = {}): LineEvaluationResponse {
  return { ...evaluationPliesFixture(), ...overrides }
}

describe('EvalChart', () => {
  beforeEach(() => {
    mockEvaluate.mockReset()
  })
  afterEach(() => {
    vi.clearAllTimers()
  })

  it('builds plies from the active line, loads the evaluation and renders points', async () => {
    const pending = deferred<LineEvaluationResponse>()
    mockEvaluate.mockReturnValueOnce(pending.promise)
    const lines = sampleLines('x')
    const wrapper = mount(EvalChart, {
      props: { lines, activeLineId: 'x-a', activeMoveIndex: 0, showEngineSuggestion: false },
    })
    expect(wrapper.text()).toContain('Đang phân tích')
    expect(wrapper.text()).toContain('Đang gọi engine cho 3 nước…')
    expect(mockEvaluate).toHaveBeenCalledTimes(1)
    const request = mockEvaluate.mock.calls[0][0]
    expect(request.openingFen).toBeUndefined()
    expect(request.plies).toHaveLength(4)
    expect(request.plies[0]).toMatchObject({
      ply: 0,
      sideToMove: 'red',
      fen: boardToXiangqiFen(initialBoard, 'red', 1),
    })
    expect(request.plies[1]).toMatchObject({ ply: 1, sideToMove: 'black', nextMove: lines[0].moves![0] })
    expect(request.plies[1].fen).toBe('rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C2C4/9/RNBAKABNR b - - 0 1')
    expect(request.plies[2].sideToMove).toBe('red')
    expect(request.plies[3].sideToMove).toBe('black')

    pending.resolve(makeResponse())
    await flushPromises()
    expect(wrapper.find('.eval-chart-svg').exists()).toBe(true)
    expect(wrapper.findAll('.eval-chart-point')).toHaveLength(3)
    expect(wrapper.find('.eval-chart-point.is-active').exists()).toBe(true)
    expect(wrapper.text()).toContain('Nước 0:')
    expect(wrapper.text()).toContain('Cân bằng')
    expect(wrapper.text()).toContain('Best: Pháo 2 bình 5')
    expect(wrapper.text()).toContain('Nước tốt nhất')
    expect(wrapper.text()).toContain('(−0cp)')
    expect(wrapper.find('.eval-chart-points g.is-good').exists()).toBe(true)
    expect(wrapper.find('.eval-chart-points g.is-best').exists()).toBe(true)
    expect(wrapper.find('.eval-chart-axis').exists()).toBe(true)

    await wrapper.findAll('.eval-chart-point circle')[1].trigger('click')
    expect(wrapper.emitted('selectMove')?.[0]).toEqual(['x-a', 1])

    await wrapper.setProps({ activeMoveIndex: 1 })
    expect(wrapper.text()).toContain('Nước 1:')
    expect(wrapper.text()).toContain('Nước 1: Cân bằng')
    expect(wrapper.text()).toContain('Best: Mã 2 tiến 3')
    expect(wrapper.text()).toContain('Tốt')
    expect(wrapper.find('.eval-chart-point.is-active circle').attributes('r')).toBe('6')
    expect(wrapper.find('.eval-chart-point.is-past').exists()).toBe(true)

    const checkbox = wrapper.find('.eval-chart-toggle input')
    await checkbox.setValue(true)
    expect(wrapper.emitted('update:showEngineSuggestion')?.[0]).toEqual([true])
    wrapper.unmount()
  })

  it('handles lines without moves, response errors and fallback error text', async () => {
    const noMoves = mount(EvalChart, {
      props: {
        lines: [{ id: 'empty', title: 'Empty', moves: [] }],
        activeLineId: 'empty',
        activeMoveIndex: 0,
        showEngineSuggestion: false,
      },
    })
    await flushPromises()
    expect(mockEvaluate).not.toHaveBeenCalled()
    expect(noMoves.text()).toContain('Chưa có dữ liệu')
    expect(noMoves.text()).toContain('Đang chờ dữ liệu phân tích')
    noMoves.unmount()

    const missingMoves = mount(EvalChart, {
      props: {
        lines: [{ id: 'missing', title: 'Missing' }],
        activeLineId: 'unknown',
        activeMoveIndex: 0,
        showEngineSuggestion: false,
      },
    })
    await flushPromises()
    expect(mockEvaluate).not.toHaveBeenCalled()
    missingMoves.unmount()

    mockEvaluate.mockRejectedValueOnce(new Error('line failed'))
    const error = mount(EvalChart, {
      props: {
        lines: sampleLines('e'),
        activeLineId: 'e-a',
        activeMoveIndex: 0,
        showEngineSuggestion: false,
      },
    })
    await flushPromises()
    expect(error.find('.eval-chart-placeholder.error').text()).toBe('line failed')
    expect(error.find('.eval-chart-svg').exists()).toBe(false)
    error.unmount()

    mockEvaluate.mockRejectedValueOnce('raw failure')
    const raw = mount(EvalChart, {
      props: {
        lines: sampleLines('r'),
        activeLineId: 'r-a',
        activeMoveIndex: 0,
        showEngineSuggestion: false,
      },
    })
    await flushPromises()
    expect(raw.find('.eval-chart-placeholder.error').text()).toBe('Không thể đánh giá ván cờ.')
    raw.unmount()
  })

  it('emits engine best move suggestions only when toggled on and valid', async () => {
    mockEvaluate.mockResolvedValue(makeResponse())
    const wrapper = mount(EvalChart, {
      props: {
        lines: sampleLines('x'),
        activeLineId: 'x-a',
        activeMoveIndex: 0,
        showEngineSuggestion: false,
      },
    })
    await flushPromises()
    expect(wrapper.emitted('engineBestMove')?.at(-1)).toEqual([null])

    await wrapper.setProps({ showEngineSuggestion: true })
    expect(wrapper.emitted('engineBestMove')?.at(-1)).toEqual([
      {
        from: { file: 7, rank: 7 },
        to: { file: 4, rank: 7 },
        side: 'red',
        uci: 'h2e2',
      },
    ])
    await wrapper.setProps({ showEngineSuggestion: false })
    expect(wrapper.emitted('engineBestMove')?.at(-1)).toEqual([null])

    // Invalid/short bestMove notation produces no suggestion.
    const invalid = makeResponse()
    invalid.plies = [
      {
        ply: 0,
        fen: 'f',
        sideToMove: 'red',
        cp: 0,
        perspective: 'red',
        bestMove: 'z9z9',
        pv: [],
        depth: 1,
        status: 'ok',
      },
      {
        ply: 1,
        fen: 'f1',
        sideToMove: 'black',
        cp: 0,
        perspective: 'red',
        bestMove: 'ab',
        pv: [],
        depth: 1,
        status: 'ok',
      },
      {
        ply: 2,
        fen: 'f2',
        sideToMove: 'red',
        cp: 0,
        perspective: 'red',
        bestMove: 'a0a1',
        pv: [],
        depth: 1,
        status: 'ok',
      },
    ]
    mockEvaluate.mockResolvedValueOnce(invalid)
    await wrapper.setProps({ activeLineId: 'x-b', showEngineSuggestion: true, activeMoveIndex: 0 })
    await flushPromises()
    expect(wrapper.emitted('engineBestMove')?.at(-1)).toEqual([null])
    expect(wrapper.text()).toContain('Best: z9z9')
    await wrapper.setProps({ activeMoveIndex: 1 })
    expect(wrapper.text()).toContain('Best: ab')
    await wrapper.setProps({ activeMoveIndex: 2 })
    expect(wrapper.text()).toContain('Best: Xe 9 tiến 1')
    wrapper.unmount()
  })

  it('renders custom initial FEN lines and clamps extreme scores', async () => {
    const customLine = {
      id: 'custom',
      title: 'Custom',
      initialFen: '4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1',
      moves: [
        { id: 'c1', side: 'red' as const, from: { file: 4, rank: 9 }, to: { file: 4, rank: 8 }, comment: '' },
      ],
    }
    mockEvaluate.mockResolvedValueOnce({
      engine: 'pikafish',
      plies: [
        {
          ply: 0,
          fen: 'a',
          sideToMove: 'red',
          cp: 2000,
          perspective: 'red',
          bestMove: 'e0e1',
          pv: [],
          depth: 1,
          status: 'ok',
          classification: 'blunder',
        },
        {
          ply: 1,
          fen: 'b',
          sideToMove: 'black',
          cp: -2000,
          perspective: 'red',
          pv: [],
          depth: 1,
          status: 'ok',
        },
      ],
    })
    const wrapper = mount(EvalChart, {
      props: {
        lines: [
          customLine,
          {
            ...customLine,
            id: 'broken',
            moves: [
              { id: 'bad', side: 'red', from: { file: 0, rank: 0 }, to: { file: 0, rank: 1 }, comment: '' },
            ],
          },
        ],
        activeLineId: 'custom',
        activeMoveIndex: 0,
        showEngineSuggestion: false,
      },
    })
    await flushPromises()
    expect(mockEvaluate.mock.calls[0][0].openingFen).toBe(customLine.initialFen)
    expect(mockEvaluate.mock.calls[0][0].plies[1].sideToMove).toBe('black')
    expect(wrapper.text()).toContain('Đỏ +2000')
    expect(wrapper.find('.eval-chart-point.is-blunder').exists()).toBe(true)
    expect(wrapper.find('.eval-chart-score-marker').attributes('style')).toContain('left: 100%')

    await wrapper.setProps({ activeMoveIndex: 1 })
    expect(wrapper.text()).toContain('Đen +2000')
    expect(wrapper.find('.eval-chart-score-marker').attributes('style')).toContain('left: 0%')

    mockEvaluate.mockResolvedValueOnce({ engine: 'pikafish', plies: [] })
    await wrapper.setProps({ activeLineId: 'broken' })
    await flushPromises()
    expect(mockEvaluate.mock.calls[1][0].plies).toHaveLength(2)
    wrapper.unmount()
  })

  it('clears stale results and ignores late responses/errors when switching lines', async () => {
    const first = deferred<LineEvaluationResponse>()
    const second = deferred<LineEvaluationResponse>()
    mockEvaluate.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = mount(EvalChart, {
      props: {
        lines: sampleLines('x'),
        activeLineId: 'x-a',
        activeMoveIndex: 0,
        showEngineSuggestion: false,
      },
    })
    await wrapper.setProps({ activeLineId: 'x-b' })
    expect(mockEvaluate).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Đang phân tích')

    const fresh: LineEvaluationResponse = {
      engine: 'pikafish',
      plies: [
        {
          ply: 0,
          fen: 'fresh',
          sideToMove: 'red',
          cp: 450,
          perspective: 'red',
          bestMove: 'b2e2',
          pv: [],
          depth: 3,
          status: 'ok',
          classification: 'excellent',
          cpLoss: 5,
        },
      ],
    }
    second.resolve(fresh)
    await flushPromises()
    expect(wrapper.text()).toContain('Đỏ +450')
    expect(wrapper.text()).toContain('Best: Pháo 8 bình 5')
    expect(wrapper.text()).toContain('Rất tốt')

    // Late success from the old line must not replace the new line's chart.
    first.resolve(
      makeResponse({
        plies: [
          {
            ply: 0,
            fen: 'stale',
            sideToMove: 'red',
            cp: -900,
            perspective: 'red',
            bestMove: 'h2e2',
            pv: [],
            depth: 2,
            status: 'ok',
            classification: 'blunder',
            cpLoss: 500,
          },
        ],
      }),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('Đỏ +450')
    expect(wrapper.text()).not.toContain('Đen +900')
    expect(wrapper.text()).not.toContain('Sai nghiêm trọng')

    // Late failure from an aborted line is ignored too.
    const third = deferred<LineEvaluationResponse>()
    const fourth = deferred<LineEvaluationResponse>()
    mockEvaluate.mockReturnValueOnce(third.promise).mockReturnValueOnce(fourth.promise)
    await wrapper.setProps({ activeLineId: 'x-a' })
    await wrapper.setProps({ activeLineId: 'x-b' })
    fourth.resolve(fresh)
    await flushPromises()
    third.reject(new Error('stale error'))
    await flushPromises()
    expect(wrapper.text()).toContain('Đỏ +450')
    expect(wrapper.find('.eval-chart-placeholder.error').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ignores unknown classification and missing cp values gracefully', async () => {
    mockEvaluate.mockResolvedValueOnce({
      engine: 'pikafish',
      plies: [
        {
          ply: 0,
          fen: 'f',
          sideToMove: 'red',
          cp: -30,
          perspective: 'red',
          pv: [],
          depth: 1,
          status: 'ok',
          classification: 'unknown',
        },
      ],
    })
    const wrapper = mount(EvalChart, {
      props: {
        lines: sampleLines('x'),
        activeLineId: 'x-a',
        activeMoveIndex: 0,
        showEngineSuggestion: false,
      },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Cân bằng')
    expect(wrapper.text()).toContain('Chưa rõ')
    expect(wrapper.find('.eval-chart-point.is-unknown').exists()).toBe(true)
    wrapper.unmount()
  })
})
