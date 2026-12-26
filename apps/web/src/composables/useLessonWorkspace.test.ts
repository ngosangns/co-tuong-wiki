import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, makeMove, sampleLesson, sampleSummaries } from '../test/fixtures'

vi.mock('../api/client', () => ({
  fetchCategories: vi.fn(),
  fetchLessons: vi.fn(),
  fetchLesson: vi.fn(),
  analyzePosition: vi.fn(),
  evaluateLine: vi.fn(),
  fetchOpeningBook: vi.fn(),
  fetchCombinedLesson: vi.fn(),
  fetchCombinedNextSteps: vi.fn(),
}))

import { analyzePosition, fetchCategories, fetchLesson, fetchLessons } from '../api/client'
import { useLessonWorkspace } from './useLessonWorkspace'

const mockCategories = vi.mocked(fetchCategories)
const mockLessons = vi.mocked(fetchLessons)
const mockLesson = vi.mocked(fetchLesson)
const mockAnalyze = vi.mocked(analyzePosition)

describe('useLessonWorkspace', () => {
  let ws!: ReturnType<typeof useLessonWorkspace>
  let wrapper: ReturnType<typeof mount> | null = null

  const Harness = defineComponent({
    setup() {
      ws = useLessonWorkspace()
      return () => h('div')
    },
  })

  beforeEach(() => {
    window.history.replaceState({}, '', '/')
    mockCategories.mockReset().mockResolvedValue(['Khai cuộc', 'Trung cuộc'])
    mockLessons.mockReset().mockResolvedValue(sampleSummaries())
    mockLesson
      .mockReset()
      .mockImplementation(async (id: string) => sampleLesson(id, { title: `Title ${id}` }))
    mockAnalyze.mockReset().mockResolvedValue({
      fen: 'f',
      sideToMove: 'red',
      score: { cp: 0, perspective: 'red' },
      principalVariation: [],
      depth: 1,
      source: 'uci',
      status: 'ready',
    })
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
  })

  async function mountWorkspace(path = '/') {
    window.history.replaceState({}, '', path)
    wrapper = mount(Harness)
    await flushPromises()
    return ws
  }

  it('loads the catalog, derives choice/target state and switches lessons', async () => {
    const workspace = await mountWorkspace()
    expect(workspace.activeLessonId.value).toBe('lesson-a')
    expect(workspace.activeLesson.value?.title).toBe('Title lesson-a')
    expect(workspace.lesson.value.lines).toHaveLength(2)
    expect(workspace.principleCount.value).toBeGreaterThan(0)
    expect(workspace.isPrinciplesExpanded.value).toBe(true)
    expect(workspace.isSidebarOpen.value).toBe(false)
    expect(workspace.activeMobileTab.value).toBe('board')
    expect(workspace.mobileTabs.map((tab) => tab.id)).toEqual(['board', 'graph', 'info'])
    expect(workspace.isCombinedPage.value).toBe(false)
    expect(workspace.summaries.value).toHaveLength(3)
    expect(workspace.lessonsForCategory('Khai cuộc').map((item) => item.id)).toEqual(['lesson-a', 'lesson-b'])
    expect(workspace.lessonsForCategory('Trung cuộc').map((item) => item.id)).toEqual(['lesson-c'])

    // Choice prompt sits on ply 0; both lines expose options there.
    expect(workspace.shouldShowChoice.value).toBe(true)
    expect(workspace.visibleChoiceOptions.value).toHaveLength(2)
    expect(workspace.choiceFeedback.value).toBeNull()
    expect(workspace.activeMoveComment.value).toBe('')
    expect(workspace.canGoPrevious.value).toBe(false)
    expect(workspace.canGoNext.value).toBe(true)
    expect(workspace.nextMovePreviews.value).toHaveLength(1)
    expect(workspace.nextMovePreviews.value[0].id).toBe('lesson-a-a1')

    workspace.player.chooseMove('lesson-a-a1')
    expect(workspace.player.activeMoveIndex.value).toBe(1)
    expect(workspace.choiceFeedback.value?.feedback).toBe('Correct lesson-a')
    expect(workspace.shouldShowChoice.value).toBe(false)
    expect(workspace.activeMoveComment.value).toBe('a1 comment lesson-a')
    expect(workspace.canGoPrevious.value).toBe(true)
    expect(workspace.nextMovePreviews.value).toHaveLength(2)

    workspace.togglePrinciples()
    expect(workspace.isPrinciplesExpanded.value).toBe(false)
    workspace.toggleSidebar()
    expect(workspace.isSidebarOpen.value).toBe(true)
    workspace.activeMobileTab.value = 'info'
    workspace.selectLessonAndResetTab('lesson-b')
    expect(workspace.isSidebarOpen.value).toBe(false)
    expect(workspace.activeMobileTab.value).toBe('board')
    expect(workspace.activeLessonId.value).toBe('lesson-b')
    await flushPromises()
    expect(workspace.activeLesson.value?.title).toBe('Title lesson-b')
    expect(workspace.lesson.value.id).toBe('lesson-b')
    expect(workspace.player.activeLineId.value).toBe('lesson-b-a')
    expect(workspace.player.activeMoveIndex.value).toBe(0)
  })

  it('jumps to graph moves and preview moves', async () => {
    const workspace = await mountWorkspace()
    workspace.goToGraphMove('lesson-a-b', 2)
    expect(workspace.player.activeLineId.value).toBe('lesson-a-b')
    expect(workspace.player.activeMoveIndex.value).toBe(2)
    expect(workspace.activeMoveComment.value).toBe('b2 comment lesson-a')

    workspace.goToGraphMove('lesson-a-a', 0)
    const firstTarget = workspace.nextMovePreviews.value[0]
    expect(firstTarget.id).toBe('lesson-a-a1')
    workspace.goToPreviewMove(firstTarget)
    expect(workspace.player.activeMoveIndex.value).toBe(1)

    // A move that is not among the next targets does nothing.
    const indexBefore = workspace.player.activeMoveIndex.value
    workspace.goToPreviewMove(makeMove('unknown', { to: { file: 0, rank: 0 } }))
    expect(workspace.player.activeMoveIndex.value).toBe(indexBefore)

    // Exercise a preview target from the second branch after keying by signature.
    workspace.goToGraphMove('lesson-a-a', 1)
    const targets = workspace.nextMovePreviews.value
    expect(targets.length).toBe(2)
    const second = targets[1]
    workspace.goToPreviewMove(second)
    expect(workspace.player.activeMoveIndex.value).toBe(2)
  })

  it('does not load the catalog on the combined page and exposes the empty lesson', async () => {
    const workspace = await mountWorkspace('/combined')
    expect(workspace.isCombinedPage.value).toBe(true)
    expect(mockCategories).not.toHaveBeenCalled()
    expect(workspace.lesson.value.title).toBe('Đang tải bài học')
    expect(workspace.lesson.value.lines).toEqual([])
    expect(workspace.activeLesson.value).toBeNull()
  })

  it('loads from a lesson route id on a trailing-slash path', async () => {
    const workspace = await mountWorkspace('/lessons/lesson-c/')
    expect(workspace.activeLessonId.value).toBe('lesson-c')
    await flushPromises()
    expect(workspace.lesson.value.title).toBe('Title lesson-c')
  })
})
