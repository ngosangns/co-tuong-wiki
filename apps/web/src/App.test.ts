import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lesson, LessonSummary } from './api/types'
import {
  deferred,
  evaluationFixture,
  evaluationPliesFixture,
  flushPromises,
  sampleLesson,
  sampleSummaries,
} from './test/fixtures'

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
  fetchCategories,
  fetchLesson,
  fetchLessons,
  fetchOpeningBook,
} from './api/client'
import App from './App.vue'

const mockCategories = vi.mocked(fetchCategories)
const mockLessons = vi.mocked(fetchLessons)
const mockLesson = vi.mocked(fetchLesson)
const mockEvaluateLine = vi.mocked(evaluateLine)
const mockAnalyze = vi.mocked(analyzePosition)
const mockOpening = vi.mocked(fetchOpeningBook)

let wrapper: VueWrapper | null = null
let lessonBodies: Record<string, Lesson>
let summaries: LessonSummary[]

function installDefaults() {
  lessonBodies = {
    'lesson-a': sampleLesson('lesson-a', { title: 'Title lesson-a' }),
    'lesson-b': sampleLesson('lesson-b', { title: 'Title lesson-b' }),
    'lesson-c': sampleLesson('lesson-c', { title: 'Title lesson-c', category: 'Trung cuộc' }),
  }
  summaries = sampleSummaries().map((item) => ({
    ...item,
    title: lessonBodies[item.id]?.title ?? item.title,
  }))
  mockCategories.mockReset().mockResolvedValue(['Khai cuộc', 'Trung cuộc'])
  mockLessons.mockReset().mockResolvedValue(summaries)
  mockLesson.mockReset().mockImplementation(async (id: string) => lessonBodies[id])
  mockEvaluateLine.mockReset().mockResolvedValue(evaluationPliesFixture())
  mockAnalyze.mockReset().mockResolvedValue(evaluationFixture())
  mockOpening.mockReset().mockResolvedValue({ available: false, fen: 'fen', visits: 0, moves: [] })
}

async function mountApp() {
  wrapper = mount(App, { attachTo: document.body })
  await flushPromises()
  await flushPromises()
  await nextTick()
  return wrapper
}

function titleText(app: VueWrapper) {
  return app.find('.wiki-article h2').text()
}

describe('App lesson screen', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/')
    installDefaults()
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    window.history.replaceState({}, '', '/')
  })

  it('shows loading, then the selected lesson with board, comments, graph and evaluation', async () => {
    const categories = deferred<string[]>()
    mockCategories.mockReturnValueOnce(categories.promise)
    wrapper = mount(App, { attachTo: document.body })
    expect(wrapper.find('.app-status').text()).toBe('Đang tải dữ liệu bài học...')
    categories.resolve(['Khai cuộc', 'Trung cuộc'])
    await flushPromises()
    await flushPromises()
    await nextTick()
    expect(wrapper.find('.app-status').exists()).toBe(false)
    expect(titleText(wrapper)).toBe('Title lesson-a')
    expect(wrapper.find('.lesson-topbar').text()).toContain('Khai cuộc · Nhập môn')
    expect(wrapper.findAll('.piece-slot')).toHaveLength(32)
    expect(wrapper.text()).toContain('Chọn nước đi đúng')
    expect(wrapper.findAll('.choice-options button')).toHaveLength(2)
    expect(wrapper.findAll('.move-breadcrumb-button')).toHaveLength(1)
    expect(wrapper.find('.eval-chart-svg').exists()).toBe(true)
    expect(mockEvaluateLine).toHaveBeenCalled()
    expect(wrapper.find('.skip-link').attributes('href')).toBe('#board-stage')
    expect(mockOpening).toHaveBeenCalled()
  })

  it('plays choice options, navigates moves and updates feedback', async () => {
    const app = await mountApp()
    expect(app.text()).toContain('Chọn nước đi đúng')
    const options = app.findAll('.choice-options button')
    await options[1].trigger('click')
    expect(app.find('.choice-feedback').classes()).toContain('danger')
    expect(app.text()).toContain('Cảnh báo')
    expect(app.text()).toContain('Danger lesson-a')
    expect(app.find('.board-move-comment').text()).toContain('b1 comment lesson-a')

    // Dismissing to the previous ply brings the choice prompt back.
    const previous = app
      .findAll('.board-controls button')
      .find((button) => button.text().includes('Nước trước'))!
    await previous.trigger('click')
    expect(app.text()).toContain('Chọn nước đi đúng')

    const correct = app.findAll('.choice-options button')[0]
    await correct.trigger('click')
    expect(app.find('.choice-feedback').classes()).toContain('correct')
    expect(app.find('.choice-feedback').text()).toContain('Nhận xét')
    expect(app.find('.board-move-comment').text()).toContain('a1 comment lesson-a')

    const next = app.findAll('.board-controls button').find((button) => button.text().includes('Nước kế'))!
    await next.trigger('click')
    expect(app.find('.board-move-comment').text()).toContain('a2 comment lesson-a')
    expect(app.findAll('.move-breadcrumb-button')).toHaveLength(3)
  })

  it('toggles the sidebar and principles panel', async () => {
    const app = await mountApp()
    expect(app.find('.sidebar-overlay').exists()).toBe(false)
    await app.find('.mobile-nav-toggle').trigger('click')
    expect(app.find('.library-panel').classes()).toContain('is-open')
    expect(app.find('.sidebar-overlay').exists()).toBe(true)
    await app.find('.sidebar-overlay').trigger('click')
    expect(app.find('.library-panel').classes()).not.toContain('is-open')

    const principles = app.find('.principles')
    expect(principles.classes()).toContain('expanded')
    await app.find('.principles-toggle').trigger('click')
    expect(app.find('.principles').classes()).not.toContain('expanded')
    await app.find('.principles-toggle').trigger('click')
    expect(app.find('.principles').classes()).toContain('expanded')
  })

  it('switches from lesson A to B inside the app, clears A while loading and ignores late A/B answers', async () => {
    const app = await mountApp()
    expect(titleText(app)).toBe('Title lesson-a')

    const pending = new Map<string, ReturnType<typeof deferred<Lesson>>>()
    mockLesson.mockImplementation((id: string) => {
      const item = deferred<Lesson>()
      pending.set(id, item)
      return item.promise
    })

    const lessonButton = (title: string) =>
      app.findAll('.lesson-child').find((button) => button.text().includes(title))!

    await lessonButton('Title lesson-b').trigger('click')
    await nextTick()
    expect(window.location.pathname).toBe('/lessons/lesson-b')
    expect(titleText(app)).toBe('Đang tải bài học')
    expect(app.find('.app-status').text()).toBe('Đang tải dữ liệu bài học...')
    expect(app.find('.board-move-comment').exists()).toBe(false)
    expect(app.find('.choice-options').exists()).toBe(false)
    expect(app.find('.eval-chart-svg').exists()).toBe(false)

    // Select C while B is still pending, then let C resolve and B arrive late.
    await app
      .findAll('.topic')
      .find((topic) => topic.text().includes('Trung cuộc'))!
      .trigger('click')
    await lessonButton('Title lesson-c').trigger('click')
    await nextTick()
    expect(window.location.pathname).toBe('/lessons/lesson-c')
    pending.get('lesson-c')!.resolve(lessonBodies['lesson-c'])
    await flushPromises()
    await nextTick()
    expect(titleText(app)).toBe('Title lesson-c')
    expect(app.find('.lesson-topbar').text()).toContain('Trung cuộc')
    expect(app.find('.choice-options').text()).toContain('Option A1 lesson-c')
    expect(app.find('.choice-options').text()).not.toContain('lesson-b')

    pending.get('lesson-b')!.resolve(lessonBodies['lesson-b'])
    await flushPromises()
    await nextTick()
    expect(titleText(app)).toBe('Title lesson-c')
    expect(app.find('.choice-options').text()).toContain('Option A1 lesson-c')
    expect(app.find('.lesson-child.active').text()).toContain('Title lesson-c')

    // Back/forward through history goes to B and shows B's content only.
    window.history.pushState({}, '', '/lessons/lesson-b')
    window.dispatchEvent(new PopStateEvent('popstate'))
    await nextTick()
    expect(pending.has('lesson-b') && pending.get('lesson-b')!.promise).toBeTruthy()
    expect(titleText(app)).toBe('Đang tải bài học')
    pending.get('lesson-b')!.resolve(lessonBodies['lesson-b'])
    await flushPromises()
    await nextTick()
    expect(titleText(app)).toBe('Title lesson-b')
    expect(app.find('.lesson-topbar').text()).toContain('Khai cuộc')
    expect(app.find('.choice-options').text()).toContain('Option A1 lesson-b')
    expect(app.find('.choice-options').text()).not.toContain('lesson-c')
  })

  it('clears the old lesson on a selection error and recovers on the next selection', async () => {
    const app = await mountApp()
    const failing = deferred<Lesson>()
    mockLesson.mockReturnValueOnce(failing.promise)
    await app
      .findAll('.lesson-child')
      .find((button) => button.text().includes('Title lesson-b'))!
      .trigger('click')
    await nextTick()
    failing.reject(new Error('lesson offline'))
    await flushPromises()
    await nextTick()
    expect(app.find('.app-status').text()).toBe('lesson offline')
    expect(titleText(app)).toBe('Đang tải bài học')
    expect(app.find('.board-move-comment').exists()).toBe(false)

    const recovering = deferred<Lesson>()
    mockLesson.mockReturnValueOnce(recovering.promise)
    await app
      .findAll('.lesson-child')
      .find((button) => button.text().includes('Title lesson-a'))!
      .trigger('click')
    await nextTick()
    recovering.resolve(lessonBodies['lesson-a'])
    await flushPromises()
    await nextTick()
    expect(app.find('.app-status').exists()).toBe(false)
    expect(titleText(app)).toBe('Title lesson-a')
  })

  it('shows catalog load errors and handles an empty catalog', async () => {
    mockCategories.mockRejectedValueOnce(new Error('catalog offline'))
    const failed = await mountApp()
    expect(failed.find('.app-status').text()).toBe('catalog offline')
    expect(failed.findAll('.lesson-child')).toHaveLength(0)
    expect(titleText(failed)).toBe('Đang tải bài học')
    failed.unmount()
    wrapper = null

    installDefaults()
    mockCategories.mockResolvedValue([])
    mockLessons.mockResolvedValue([])
    mockLesson.mockClear()
    const empty = await mountApp()
    expect(empty.find('.app-status').exists()).toBe(false)
    expect(empty.findAll('.lesson-child')).toHaveLength(0)
    expect(mockLesson).not.toHaveBeenCalled()
    expect(titleText(empty)).toBe('Đang tải bài học')
  })

  it('handles long titles and comments', async () => {
    const longTitle = 'Một bài học rất dài '.repeat(20).trim()
    const longComment = 'Bình luận rất dài '.repeat(50).trim()
    const lesson = sampleLesson('lesson-a', { title: longTitle })
    lesson.lines[0].moves![0].comment = longComment
    lessonBodies['lesson-a'] = lesson
    summaries[0] = { ...summaries[0], title: longTitle }
    mockLessons.mockResolvedValue(summaries)
    mockLesson.mockImplementation(async (id: string) => lessonBodies[id])
    const app = await mountApp()
    expect(app.find('.wiki-article h2').text()).toBe(longTitle)
    // Advance one ply to show the long comment.
    const play = app.findAll('.choice-options button')[0]
    await play.trigger('click')
    expect(app.find('.board-move-comment').text()).toBe(longComment)
  })

  it('plays opening-book suggestions that match the next move and ignores unrelated ones', async () => {
    mockOpening.mockResolvedValue({
      available: true,
      fen: 'fen',
      visits: 10,
      moves: [
        { move: '7,7->4,7', notation: 'Pháo 2 bình 5', name: 'Pháo đầu', frequency: 8, popularity: 0.8 },
        { move: '0,0->0,1', notation: 'Xe 9 tiến 1', name: '', frequency: 2, popularity: 0.2 },
      ],
    })
    const app = await mountApp()
    const suggestions = app.findAll('.opening-suggestion-button')
    expect(suggestions).toHaveLength(2)
    await suggestions[1].trigger('click')
    expect(app.text()).toContain('Chọn nước đi đúng')
    await suggestions[0].trigger('click')
    await nextTick()
    expect(app.find('.board-move-comment').text()).toContain('a1 comment lesson-a')
  })

  it('shows the engine suggestion from the chart, ignores non-lesson moves and clears it when toggled off', async () => {
    const plies = evaluationPliesFixture()
    plies.plies[0].bestMove = 'h2e1'
    mockEvaluateLine.mockResolvedValue(plies)
    const app = await mountApp()
    expect(app.find('.engine-suggestion-source').exists()).toBe(false)
    const checkbox = app.find('.eval-chart-toggle input')
    await checkbox.setValue(true)
    await flushPromises()
    await nextTick()
    expect(app.find('.engine-suggestion-source').exists()).toBe(true)
    expect(app.find('.engine-suggestion-arrow').exists()).toBe(true)
    // The engine's move is not in the lesson's next moves, so clicking it keeps the ply.
    await app.find('.engine-suggestion-source').trigger('click')
    expect(app.find('.board-move-comment').exists()).toBe(false)
    expect(app.text()).toContain('Chọn nước đi đúng')

    await app.find('.eval-chart-toggle input').setValue(false)
    await flushPromises()
    await nextTick()
    expect(app.find('.engine-suggestion-source').exists()).toBe(false)
  })

  it('switches mobile dock tabs', async () => {
    const app = await mountApp()
    const dockButtons = app.findAll('.lesson-mobile-dock-button')
    expect(dockButtons).toHaveLength(2)
    await dockButtons[1].trigger('click')
    expect(app.findAll('.lesson-mobile-dock-button')[1].classes()).toContain('active')
    await dockButtons[0].trigger('click')
    expect(app.findAll('.lesson-mobile-dock-button')[0].classes()).toContain('active')
  })
})
