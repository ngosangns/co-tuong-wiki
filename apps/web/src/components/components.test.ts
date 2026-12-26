import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import XiangqiBoard from './XiangqiBoard.vue'
import EvaluationPanel from './EvaluationPanel.vue'
import LessonTopbar from './LessonTopbar.vue'
import LessonInspectorPanel from './LessonInspectorPanel.vue'
import LessonMobileDock from './LessonMobileDock.vue'
import LibraryPanel from './LibraryPanel.vue'
import MoveBreadcrumb from './MoveBreadcrumb.vue'
import MoveMinimap from './MoveMinimap.vue'
import { initialBoard, type LessonMove } from '../core/xiangqi'
import { evaluationFixture, makeMove, sampleLines } from '../test/fixtures'

describe('XiangqiBoard', () => {
  it('renders 90 squares, standard file labels, pieces and accessible labels', () => {
    const wrapper = mount(XiangqiBoard, {
      props: { board: initialBoard },
    })
    expect(wrapper.findAll('.board-square')).toHaveLength(90)
    expect(wrapper.findAll('.piece-slot')).toHaveLength(32)
    expect(wrapper.find('.board-file-labels-top').text().replace(/\s+/g, '')).toBe('123456789')
    expect(wrapper.find('.board-file-labels-bottom').text().replace(/\s+/g, '')).toBe('987654321')
    const squares = wrapper.findAll('.board-square')
    expect(squares[0].attributes('aria-label')).toBe('Ô Đỏ 1-9, Đen 9-0')
    expect(squares[3].classes()).toContain('is-palace')
    expect(squares[2 * 9 + 2].classes()).not.toContain('is-palace')
    expect(squares[9 * 4].classes()).toContain('is-river-border')
    expect(squares[0].find('*')?.exists()).toBe(false)
    wrapper.unmount()
  })

  it('highlights current move from/to and palace/river classes', () => {
    const move: LessonMove = makeMove('m1', { from: { file: 1, rank: 7 }, to: { file: 4, rank: 7 } })
    const wrapper = mount(XiangqiBoard, {
      props: { board: initialBoard, currentMove: move },
    })
    const squares = wrapper.findAll('.board-square')
    const fromSquare = squares[7 * 9 + 1]
    const toSquare = squares[7 * 9 + 4]
    expect(fromSquare.classes()).toContain('is-from')
    expect(toSquare.classes()).toContain('is-to')
    expect(squares[7 * 9 + 2].classes()).not.toContain('is-from')
    // Palace squares on both ends.
    expect(squares[0 * 9 + 3].classes()).toContain('is-palace')
    expect(squares[9 * 9 + 5].classes()).toContain('is-palace')
    expect(squares[6 * 9 + 2].classes()).not.toContain('is-palace')
    wrapper.unmount()
  })

  it('renders preview moves, deduplicates identical arrows and emits on click', async () => {
    const previewA = makeMove('p1', { from: { file: 7, rank: 7 }, to: { file: 4, rank: 7 } })
    const previewB = makeMove('p2', { from: { file: 1, rank: 7 }, to: { file: 4, rank: 7 } })
    const wrapper = mount(XiangqiBoard, {
      props: {
        board: initialBoard,
        previewMoves: [
          previewA,
          { ...previewA, id: 'dup' },
          previewB,
          makeMove('missing', { from: { file: 3, rank: 4 }, to: { file: 4, rank: 4 } }),
        ],
      },
    })
    expect(wrapper.findAll('.preview-arrow')).toHaveLength(2)
    expect(wrapper.findAll('.preview-source-slot')).toHaveLength(2)
    expect(wrapper.findAll('.preview-piece-slot')).toHaveLength(2)
    expect(wrapper.findAll('.board-square.is-preview-from')).toHaveLength(2)
    expect(wrapper.findAll('.board-square.is-preview-to')).toHaveLength(1)

    await wrapper.findAll('.preview-source-slot')[0].trigger('click')
    expect(wrapper.emitted('selectPreviewMove')?.[0]).toEqual([previewA])
    await wrapper.findAll('.preview-piece-slot')[1].trigger('click')
    expect(wrapper.emitted('selectPreviewMove')?.[1]).toEqual([previewB])
    wrapper.unmount()
  })

  it('renders and selects an engine suggestion unless it matches a played preview', async () => {
    const preview = makeMove('p1', { from: { file: 7, rank: 7 }, to: { file: 4, rank: 7 } })
    const suggestion = makeMove('engine', { from: { file: 1, rank: 7 }, to: { file: 4, rank: 7 } })
    const wrapper = mount(XiangqiBoard, {
      props: { board: initialBoard, previewMoves: [preview], engineSuggestion: suggestion },
    })
    expect(wrapper.findAll('.engine-suggestion-arrow')).toHaveLength(1)
    expect(wrapper.findAll('.engine-suggestion-source')).toHaveLength(1)
    expect(wrapper.findAll('.engine-suggestion-target')).toHaveLength(1)
    await wrapper.find('.engine-suggestion-source').trigger('click')
    expect(wrapper.emitted('selectEngineMove')?.[0]).toEqual([suggestion])
    await wrapper.find('.engine-suggestion-target').trigger('click')
    expect(wrapper.emitted('selectEngineMove')?.[1]).toEqual([suggestion])

    const duplicate = mount(XiangqiBoard, {
      props: { board: initialBoard, previewMoves: [preview], engineSuggestion: preview },
    })
    expect(duplicate.findAll('.engine-suggestion-arrow')).toHaveLength(0)
    expect(duplicate.findAll('.engine-suggestion-source')).toHaveLength(0)

    const missingPiece = mount(XiangqiBoard, {
      props: {
        board: initialBoard,
        engineSuggestion: makeMove('engine', { from: { file: 3, rank: 4 }, to: { file: 4, rank: 4 } }),
      },
    })
    expect(missingPiece.findAll('.engine-suggestion-arrow')).toHaveLength(0)
    wrapper.unmount()
    duplicate.unmount()
    missingPiece.unmount()
  })

  it('emits swipe events only for mostly-horizontal gestures over the threshold', async () => {
    const wrapper = mount(XiangqiBoard, { props: { board: initialBoard } })
    const shell = wrapper.find('.xiangqi-board-shell')
    await shell.trigger('touchstart', { changedTouches: [{ screenX: 200, screenY: 200 }] })
    await shell.trigger('touchend', { changedTouches: [{ screenX: 100, screenY: 205 }] })
    expect(wrapper.emitted('swipeLeft')).toHaveLength(1)
    await shell.trigger('touchstart', { changedTouches: [{ screenX: 100, screenY: 200 }] })
    await shell.trigger('touchend', { changedTouches: [{ screenX: 180, screenY: 200 }] })
    expect(wrapper.emitted('swipeRight')).toHaveLength(1)
    await shell.trigger('touchstart', { changedTouches: [{ screenX: 100, screenY: 100 }] })
    await shell.trigger('touchend', { changedTouches: [{ screenX: 180, screenY: 300 }] })
    await shell.trigger('touchstart', { changedTouches: [{ screenX: 100, screenY: 100 }] })
    await shell.trigger('touchend', { changedTouches: [{ screenX: 120, screenY: 100 }] })
    expect(wrapper.emitted('swipeLeft')).toHaveLength(1)
    expect(wrapper.emitted('swipeRight')).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('EvaluationPanel', () => {
  const mountPanel = (props: Record<string, unknown> = {}) =>
    mount(EvaluationPanel, {
      props: {
        status: 'idle',
        board: initialBoard,
        evaluation: null,
        ...props,
      },
    })

  it('shows idle, analyzing, ready, error and empty evaluation labels', () => {
    const idle = mountPanel()
    expect(idle.text()).toContain('Chờ vị trí')
    expect(idle.text()).toContain('Chưa phân tích')
    idle.unmount()

    const analyzing = mountPanel({ status: 'analyzing' })
    expect(analyzing.text()).toContain('Đang phân tích')
    analyzing.unmount()

    const error = mountPanel({ status: 'error', evaluation: evaluationFixture(), errorMessage: 'Engine lỗi' })
    expect(error.text()).toContain('Lỗi phân tích')
    expect(error.text()).toContain('Engine lỗi')
    expect(error.text()).not.toContain('Best move')
    error.unmount()

    const wukong = mountPanel({
      status: 'ready',
      evaluation: evaluationFixture({ source: 'wukong', score: { cp: 20, perspective: 'red' } }),
    })
    expect(wukong.text()).toContain('Wukong sẵn sàng')
    expect(wukong.text()).toContain('Cân bằng')
    wukong.unmount()
  })

  it('formats red and black best moves with side-relative file numbers', () => {
    const red = mountPanel({ status: 'ready', evaluation: evaluationFixture() })
    expect(red.text()).toContain('UCI sẵn sàng')
    expect(red.text()).toContain('Đỏ +120')
    expect(red.text()).toContain('Pháo 2 bình 5')
    expect(red.text()).toContain('8 nước')
    expect(red.find('.h-2 > div').attributes('style')).toContain('56.666')
    red.unmount()

    const blackHorse = mountPanel({
      status: 'ready',
      evaluation: evaluationFixture({
        sideToMove: 'black',
        score: { cp: -300, perspective: 'red' },
        bestMove: {
          from: { file: 7, rank: 0 },
          to: { file: 6, rank: 2 },
          notation: 'h9g7',
        },
      }),
    })
    expect(blackHorse.text()).toContain('Đen +300')
    expect(blackHorse.text()).toContain('Mã 8 tiến 7')
    blackHorse.unmount()

    const clamped = mountPanel({
      status: 'ready',
      evaluation: evaluationFixture({ score: { cp: 5000, perspective: 'red' }, bestMove: undefined }),
    })
    expect(clamped.text()).toContain('Đỏ +5000')
    expect(clamped.text()).toContain('Chưa có')
    expect(clamped.find('.h-2 > div').attributes('style')).toContain('width: 100%')
    clamped.unmount()

    const negativeClamped = mountPanel({
      status: 'ready',
      evaluation: evaluationFixture({ score: { cp: -5000, perspective: 'red' } }),
    })
    expect(negativeClamped.find('.h-2 > div').attributes('style')).toContain('width: 0%')
    negativeClamped.unmount()
  })

  it('falls back to coordinates or raw notation when the piece is missing', () => {
    const fallback = mountPanel({
      status: 'ready',
      evaluation: evaluationFixture({
        bestMove: { from: { file: 3, rank: 4 }, to: { file: 4, rank: 4 }, notation: 'd4e4' },
      }),
    })
    expect(fallback.text()).toContain('d4 → e4')
    fallback.unmount()

    const rawCandidate = mountPanel({
      status: 'ready',
      evaluation: evaluationFixture({
        bestMove: { from: { file: 7, rank: 7 }, to: { file: 4, rank: 7 }, notation: 'h2e2' },
      }),
    })
    expect(rawCandidate.text()).toContain('Pháo 2 bình 5')
    rawCandidate.unmount()
  })

  it('renders compact styles', () => {
    const compact = mountPanel({ compact: true, status: 'ready', evaluation: evaluationFixture() })
    expect(compact.find('.card').classes()).toContain('p-3')
    compact.unmount()
  })
})

describe('small lesson chrome components', () => {
  it('LessonTopbar renders category, difficulty and title', () => {
    const wrapper = mount(LessonTopbar, {
      props: { title: 'Pháo đầu', category: 'Khai cuộc', difficulty: 'Nhập môn' },
    })
    expect(wrapper.text()).toContain('Khai cuộc · Nhập môn')
    expect(wrapper.find('h2').text()).toBe('Pháo đầu')
    wrapper.unmount()
  })

  it('LessonInspectorPanel expands groups and emits toggle', async () => {
    const wrapper = mount(LessonInspectorPanel, {
      props: { isExpanded: true, principleCount: 12 },
    })
    expect(wrapper.text()).toContain('12 ý')
    expect(wrapper.classes()).toContain('expanded')
    expect(wrapper.findAll('.principle-group').length).toBeGreaterThan(0)
    expect(wrapper.find('#lesson-principles').attributes('style') ?? '').not.toContain('display: none')
    await wrapper.find('.principles-toggle').trigger('click')
    expect(wrapper.emitted('toggle')).toHaveLength(1)

    const collapsed = mount(LessonInspectorPanel, {
      props: { isExpanded: false, principleCount: 1 },
    })
    expect(collapsed.classes()).not.toContain('expanded')
    expect(collapsed.find('#lesson-principles').attributes('style')).toContain('display: none')
    wrapper.unmount()
    collapsed.unmount()
  })

  it('LessonMobileDock emits tab changes and marks the active tab', async () => {
    const wrapper = mount(LessonMobileDock, { props: { activeTab: 'graph' } })
    const buttons = wrapper.findAll('button')
    expect(buttons[0].classes()).toContain('active')
    expect(buttons[0].attributes('aria-pressed')).toBe('true')
    expect(buttons[1].attributes('aria-pressed')).toBe('false')
    await buttons[1].trigger('click')
    expect(wrapper.emitted('update:activeTab')?.[0]).toEqual(['info'])
    await buttons[0].trigger('click')
    expect(wrapper.emitted('update:activeTab')?.[1]).toEqual(['graph'])
    wrapper.unmount()
  })

  it('LibraryPanel lists categories, expands lessons and emits navigation events', async () => {
    const wrapper = mount(LibraryPanel, {
      props: {
        isOpen: false,
        lessonTitle: 'Lesson A',
        categoryStats: [
          { name: 'Khai cuộc', count: 2 },
          { name: 'Trung cuộc', count: 1 },
        ],
        activeCategory: 'Khai cuộc',
        activeLessonId: 'lesson-a',
        summaries: [
          { id: 'lesson-a', title: 'Lesson A', category: 'Khai cuộc', difficulty: '' },
          { id: 'lesson-b', title: 'Lesson B', category: 'Khai cuộc', difficulty: '' },
          { id: 'lesson-c', title: 'Lesson C', category: 'Trung cuộc', difficulty: '' },
        ],
        isCategoryExpanded: (category: string) => category === 'Khai cuộc',
      },
    })
    expect(wrapper.text()).toContain('Lesson A')
    expect(wrapper.findAll('.topic')).toHaveLength(2)
    expect(wrapper.findAll('.lesson-child')).toHaveLength(2)
    expect(wrapper.findAll('.lesson-child')[0].classes()).toContain('active')
    await wrapper.findAll('.lesson-child')[1].trigger('click')
    expect(wrapper.emitted('selectLesson')?.[0]).toEqual(['lesson-b'])
    await wrapper.findAll('.topic')[1].trigger('click')
    expect(wrapper.emitted('toggleCategory')?.[0]).toEqual(['Trung cuộc'])
    await wrapper.find('.mobile-nav-toggle').trigger('click')
    expect(wrapper.emitted('toggle')).toHaveLength(1)
    expect(wrapper.find('.combined-nav-link').attributes('href')).toBe('/combined')
    expect(wrapper.find('input[type="search"]').exists()).toBe(true)

    const open = mount(LibraryPanel, {
      props: {
        isOpen: true,
        lessonTitle: '',
        categoryStats: [],
        activeCategory: '',
        activeLessonId: '',
        summaries: [],
        isCategoryExpanded: () => false,
      },
    })
    expect(open.find('.library-panel').classes()).toContain('is-open')
    expect(open.find('.mobile-nav-toggle').attributes('aria-expanded')).toBe('true')
    wrapper.unmount()
    open.unmount()
  })

  it('MoveBreadcrumb renders the active path and emits jumps', async () => {
    const lines = sampleLines('x')
    const wrapper = mount(MoveBreadcrumb, {
      props: { lines, activeLineId: 'x-a', activeMoveIndex: 2, initialFen: undefined },
    })
    const crumbs = wrapper.findAll('.move-breadcrumb-button')
    expect(crumbs).toHaveLength(3)
    expect(crumbs[0].text()).toBe('Bắt đầu')
    expect(crumbs[1].text()).toBe('Pháo 2 bình 5')
    expect(crumbs[2].text()).toBe('Mã 8 tiến 7')
    expect(crumbs[0].attributes('aria-label')).toBe('Về vị trí bắt đầu')
    expect(crumbs[2].attributes('aria-current')).toBe('step')
    await crumbs[2].trigger('click')
    expect(wrapper.emitted('selectMove')?.[0]).toEqual(['x-a', 2])
    await crumbs[0].trigger('click')
    expect(wrapper.emitted('selectMove')?.[1]).toEqual(['x-a', 0])
    wrapper.unmount()

    const missing = mount(MoveBreadcrumb, {
      props: { lines, activeLineId: 'nope', activeMoveIndex: 0 },
    })
    expect(missing.findAll('.move-breadcrumb-button')).toHaveLength(1)
    await missing.find('.move-breadcrumb-button').trigger('click')
    expect(missing.emitted('selectMove')?.[0]).toEqual(['nope', 0])
    missing.unmount()
  })

  it('MoveMinimap renders nodes, active edges and emits selection/open-graph', async () => {
    const lines = sampleLines('x')
    const wrapper = mount(MoveMinimap, {
      props: { lines, activeLineId: 'x-a', activeMoveIndex: 1 },
    })
    expect(wrapper.text()).toContain('2 biến · 5 nước')
    expect(wrapper.findAll('.move-minimap-node')).toHaveLength(5)
    expect(wrapper.findAll('.move-minimap-node.is-active')).toHaveLength(1)
    // The active path from the start node to the first move must be drawn.
    expect(wrapper.findAll('.move-minimap-active-edges line').length).toBeGreaterThan(0)
    expect(wrapper.find('.move-minimap-svg').attributes('viewBox')).toBeTruthy()
    expect(wrapper.find('.move-minimap-svg rect').exists()).toBe(true)

    const nodes = wrapper.findAll('.move-minimap-node circle')
    await nodes[0].trigger('click')
    expect(wrapper.emitted('selectMove')).toBeUndefined()
    await nodes[1].trigger('click')
    expect(wrapper.emitted('selectMove')?.[0]).toEqual(['x-a', 1])

    await wrapper.find('.move-minimap-open').trigger('click')
    expect(wrapper.emitted('openGraph')).toHaveLength(1)

    // Move further: previous active node becomes past and remains clickable.
    await wrapper.setProps({ activeMoveIndex: 2 })
    expect(wrapper.findAll('.move-minimap-node.is-past').length).toBeGreaterThan(0)
    const pastNode = wrapper.find('.move-minimap-node.is-past circle')
    if (pastNode.exists()) {
      await pastNode.trigger('click')
      expect(wrapper.emitted('selectMove')?.length).toBeGreaterThan(1)
    }
    wrapper.unmount()

    const empty = mount(MoveMinimap, {
      props: { lines: [], activeLineId: '', activeMoveIndex: 0 },
    })
    expect(empty.findAll('.move-minimap-node')).toHaveLength(0)
    expect(empty.find('.move-minimap-svg').attributes('viewBox')).toBe('0 0 320 180')
    empty.unmount()
  })
})
