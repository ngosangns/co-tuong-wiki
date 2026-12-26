import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import LessonBoardStage from './LessonBoardStage.vue'
import { initialBoard } from '../core/xiangqi'
import { boardToXiangqiFen } from '../engine/fen'
import type { EngineEvaluation, EngineStatus } from '../engine/types'
import { flushPromises, makeMove, sampleLesson } from '../test/fixtures'

vi.mock('../api/client', () => ({
  fetchOpeningBook: vi.fn(),
}))

import { fetchOpeningBook } from '../api/client'
const mockBook = vi.mocked(fetchOpeningBook)

function mountStage(overrides: Record<string, unknown> = {}) {
  const lesson = sampleLesson('x')
  const evaluation = {
    status: ref<EngineStatus>('idle'),
    evaluation: ref<EngineEvaluation | null>(null),
    errorMessage: ref(''),
  }
  return mount(LessonBoardStage, {
    props: {
      lesson,
      board: initialBoard,
      nextMovePreviews: [],
      moveEvaluation: evaluation,
      activeMoveComment: 'Nhận xét nước đi',
      activeMoveIndex: 0,
      canGoPrevious: false,
      canGoNext: true,
      shouldShowChoice: false,
      visibleChoiceOptions: [],
      choiceFeedback: null,
      ...overrides,
    },
    attachTo: document.body,
  })
}

describe('LessonBoardStage', () => {
  beforeEach(() => {
    mockBook.mockReset()
    mockBook.mockResolvedValue({ available: false, fen: 'fen', visits: 0, moves: [] })
  })

  it('renders the board, evaluation, comment and navigation buttons', async () => {
    const wrapper = mountStage()
    await flushPromises()
    expect(wrapper.find('.xiangqi-board').exists()).toBe(true)
    expect(wrapper.text()).toContain('Nhận xét nước đi')
    const buttons = wrapper.findAll('.board-controls button')
    expect(buttons[0].text()).toContain('Nước trước')
    expect(buttons[0].attributes('disabled')).toBeDefined()
    expect(buttons[1].text()).toContain('Nước kế')
    await buttons[1].trigger('click')
    expect(wrapper.emitted('next')).toHaveLength(1)
    await buttons[0].trigger('click')
    expect(wrapper.emitted('previous')).toBeUndefined()

    await wrapper.setProps({ canGoPrevious: true })
    const prev = wrapper.findAll('.board-controls button')[0]
    expect(prev.attributes('disabled')).toBeUndefined()
    await prev.trigger('click')
    expect(wrapper.emitted('previous')).toHaveLength(1)
    wrapper.unmount()
  })

  it('shows choice options, emits the selected move and renders feedback', async () => {
    const lesson = sampleLesson('x')
    const wrapper = mountStage({
      lesson,
      shouldShowChoice: true,
      visibleChoiceOptions: lesson.choice.options,
      choiceFeedback: lesson.choice.options[0],
    })
    await flushPromises()
    expect(wrapper.find('.choice-box').exists()).toBe(true)
    expect(wrapper.text()).toContain('Chọn nước đi đúng')
    const buttons = wrapper.findAll('.choice-options button')
    expect(buttons).toHaveLength(2)
    expect(buttons[0].classes()).toContain('correct')
    await buttons[1].trigger('click')
    expect(wrapper.emitted('chooseMove')).toEqual([['x-b1']])
    expect(wrapper.find('.choice-feedback').classes()).toContain('correct')
    expect(wrapper.text()).toContain('Nhận xét')
    expect(wrapper.text()).toContain('Correct x')
    // Next button is hidden while a choice is shown.
    expect(wrapper.findAll('.board-controls button')).toHaveLength(1)

    await wrapper.setProps({ choiceFeedback: lesson.choice.options[1] })
    expect(wrapper.find('.choice-feedback').classes()).toContain('danger')
    expect(wrapper.text()).toContain('Cảnh báo')
    expect(wrapper.text()).toContain('Danger x')
    wrapper.unmount()
  })

  it('forwards preview, engine and swipe events from the board', async () => {
    const preview = makeMove('p1')
    const suggestion = makeMove('s1', { from: { file: 1, rank: 7 }, to: { file: 4, rank: 7 } })
    const wrapper = mountStage({
      nextMovePreviews: [preview],
      engineSuggestion: suggestion,
    })
    await flushPromises()
    await wrapper.find('.preview-source-slot').trigger('click')
    expect(wrapper.emitted('selectPreviewMove')?.[0]).toEqual([preview])
    await wrapper.find('.engine-suggestion-source').trigger('click')
    expect(wrapper.emitted('selectEngineMove')?.[0]).toEqual([suggestion])
    const shell = wrapper.find('.xiangqi-board-shell')
    await shell.trigger('touchstart', { changedTouches: [{ screenX: 200, screenY: 100 }] })
    await shell.trigger('touchend', { changedTouches: [{ screenX: 100, screenY: 100 }] })
    expect(wrapper.emitted('swipeLeft')).toHaveLength(1)
    await shell.trigger('touchstart', { changedTouches: [{ screenX: 100, screenY: 100 }] })
    await shell.trigger('touchend', { changedTouches: [{ screenX: 200, screenY: 100 }] })
    expect(wrapper.emitted('swipeRight')).toHaveLength(1)
    wrapper.unmount()
  })

  it('forwards opening suggestions and derives the side to move for the lookup FEN', async () => {
    mockBook.mockResolvedValue({
      available: true,
      fen: 'fen',
      visits: 2,
      moves: [{ move: '7,7->4,7', notation: 'Pháo 2 bình 5', name: '', frequency: 2, popularity: 1 }],
    })
    const lesson = sampleLesson('x')
    const wrapper = mountStage({ lesson, activeMoveIndex: 0 })
    await flushPromises()
    expect(mockBook).toHaveBeenLastCalledWith(boardToXiangqiFen(initialBoard, 'red', 1))
    await wrapper.find('.opening-suggestion-button').trigger('click')
    expect(wrapper.emitted('playOpening')?.[0]).toEqual([
      { from: { file: 7, rank: 7 }, to: { file: 4, rank: 7 }, notation: 'Pháo 2 bình 5' },
    ])
    wrapper.unmount()

    // With no next move at the index but a previous move present, the opposite side moves.
    const second = mountStage({ lesson, activeMoveIndex: 3, openingDepth: 5 })
    await flushPromises()
    // flatMap moves: [x-a1 red, x-a2 black, x-a3 red, x-b1 red, x-b2 black]
    expect(mockBook).toHaveBeenCalled()
    second.unmount()

    const empty = mountStage({ lesson: { ...lesson, lines: [] }, activeMoveIndex: 0 })
    await flushPromises()
    expect(mockBook).toHaveBeenLastCalledWith(boardToXiangqiFen(initialBoard, 'red', 1))
    empty.unmount()
  })
})
