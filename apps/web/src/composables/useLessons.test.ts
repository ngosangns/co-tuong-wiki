import { effectScope, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Lesson, LessonSummary } from '../api/types'

vi.mock('../api/client', () => ({
  fetchCategories: vi.fn(),
  fetchLessons: vi.fn(),
  fetchLesson: vi.fn(),
}))

import { fetchCategories, fetchLesson, fetchLessons } from '../api/client'
import { useLessons } from './useLessons'

const mockCategories = vi.mocked(fetchCategories)
const mockLessons = vi.mocked(fetchLessons)
const mockLesson = vi.mocked(fetchLesson)

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makeLesson(id: string, category = 'Khai cuộc'): Lesson {
  return {
    id,
    title: `Lesson ${id}`,
    category,
    difficulty: 'Nhập môn',
    lines: [
      {
        id: `line-${id}`,
        title: `Line ${id}`,
        moves: [
          {
            id: `move-${id}`,
            side: 'red',
            from: { file: 7, rank: 7 },
            to: { file: 4, rank: 7 },
            comment: `comment-${id}`,
          },
        ],
      },
    ],
    choice: { prompt: '', options: [] },
  }
}

function makeSummaries(): LessonSummary[] {
  return [
    { id: 't1', title: 'Tan', category: 'Tàn cuộc', difficulty: 'Cao' },
    { id: 'c1', title: 'Cam', category: 'Cạm bẫy', difficulty: 'Vừa' },
    { id: 'k2', title: 'Khai 2', category: 'Khai cuộc', difficulty: 'Nhập môn' },
    { id: 'x1', title: 'Khac', category: 'Khác', difficulty: 'Vừa' },
    { id: 'k1', title: 'Khai 1', category: 'Khai cuộc', difficulty: 'Nhập môn' },
    { id: 'm1', title: 'Trung', category: 'Trung cuộc', difficulty: 'Vừa' },
  ]
}

function flush() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('useLessons', () => {
  let scope: ReturnType<typeof effectScope> | null = null

  beforeEach(() => {
    window.history.replaceState({}, '', '/')
    mockCategories.mockReset()
    mockLessons.mockReset()
    mockLesson.mockReset()
    mockCategories.mockResolvedValue(['Tàn cuộc', 'Cạm bẫy', 'Khai cuộc', 'Khác', 'Trung cuộc'])
    mockLessons.mockResolvedValue(makeSummaries())
    mockLesson.mockImplementation(async (id: string) => makeLesson(id))
  })

  afterEach(() => {
    scope?.stop()
    scope = null
    window.history.replaceState({}, '', '/')
  })

  function createLessons() {
    scope = effectScope()
    return scope.run(() => useLessons())!
  }

  it('loads and sorts the catalog, picks the first lesson and replaces the URL', async () => {
    const lessons = createLessons()
    expect(lessons.isLoading.value).toBe(true)
    const loading = lessons.loadCatalog()
    await expect(loading).resolves.toBeUndefined()
    await nextTick()

    expect(lessons.categories.value).toEqual(['Khai cuộc', 'Cạm bẫy', 'Trung cuộc', 'Tàn cuộc', 'Khác'])
    expect(lessons.summaries.value.map((item) => item.id)).toEqual(['k2', 'k1', 'c1', 'm1', 't1', 'x1'])
    expect(lessons.activeCategory.value).toBe('Khai cuộc')
    expect(lessons.activeLessonId.value).toBe('k2')
    expect(lessons.isCategoryExpanded('Khai cuộc')).toBe(true)
    expect(lessons.categoryStats.value).toEqual([
      { name: 'Khai cuộc', count: 2 },
      { name: 'Cạm bẫy', count: 1 },
      { name: 'Trung cuộc', count: 1 },
      { name: 'Tàn cuộc', count: 1 },
      { name: 'Khác', count: 1 },
    ])
    expect(window.location.pathname).toBe('/lessons/k2')
    expect(mockLesson).toHaveBeenCalledWith('k2')
    expect(lessons.activeLesson.value).toEqual(makeLesson('k2'))
    expect(lessons.isLoading.value).toBe(false)
    expect(lessons.errorMessage.value).toBe('')
  })

  it('uses the lesson id from the URL when it exists and falls back otherwise', async () => {
    window.history.replaceState({}, '', '/lessons/c1')
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()
    expect(lessons.activeLessonId.value).toBe('c1')
    expect(lessons.activeCategory.value).toBe('Cạm bẫy')
    expect(mockLesson).toHaveBeenCalledWith('c1')
    await flush()
    expect(lessons.activeLesson.value?.id).toBe('c1')

    scope?.stop()
    window.history.replaceState({}, '', '/lessons/missing')
    mockLesson.mockClear()
    const fallback = createLessons()
    await fallback.loadCatalog()
    await nextTick()
    expect(fallback.activeLessonId.value).toBe('k2')
    expect(window.location.pathname).toBe('/lessons/k2')
  })

  it('decodes encoded route lesson ids and handles an empty catalog', async () => {
    window.history.replaceState({}, '', '/lessons/a%20b')
    mockLessons.mockResolvedValue([{ id: 'a b', title: 'Spaced', category: 'Khai cuộc', difficulty: '' }])
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()
    expect(lessons.activeLessonId.value).toBe('a b')
    await flush()
    expect(mockLesson).toHaveBeenCalledWith('a b')

    scope?.stop()
    mockCategories.mockResolvedValue([])
    mockLessons.mockResolvedValue([])
    mockLesson.mockClear()
    window.history.replaceState({}, '', '/')
    const empty = createLessons()
    await empty.loadCatalog()
    await nextTick()
    expect(empty.categories.value).toEqual([])
    expect(empty.summaries.value).toEqual([])
    expect(empty.activeCategory.value).toBe('')
    expect(empty.activeLessonId.value).toBe('')
    expect(empty.isLoading.value).toBe(false)
    expect(mockLesson).not.toHaveBeenCalled()
  })

  it('reports catalog load errors with a fallback message', async () => {
    mockCategories.mockRejectedValueOnce(new Error('network down'))
    const lessons = createLessons()
    await lessons.loadCatalog()
    expect(lessons.errorMessage.value).toBe('network down')
    expect(lessons.isLoading.value).toBe(false)

    mockCategories.mockRejectedValueOnce('raw failure')
    await lessons.loadCatalog()
    expect(lessons.errorMessage.value).toBe('Không thể tải dữ liệu bài học.')
  })

  it('selects another lesson inside the app, updates path and category, and clears the old lesson while loading', async () => {
    mockLesson.mockResolvedValueOnce(makeLesson('k2'))
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()
    await flush()
    expect(lessons.activeLesson.value?.id).toBe('k2')

    const pending = deferred<Lesson>()
    mockLesson.mockReturnValueOnce(pending.promise)
    lessons.selectLesson('c1')
    expect(lessons.activeLessonId.value).toBe('c1')
    expect(lessons.activeCategory.value).toBe('Cạm bẫy')
    expect(lessons.isCategoryExpanded('Cạm bẫy')).toBe(true)
    expect(window.location.pathname).toBe('/lessons/c1')
    await nextTick()
    expect(lessons.activeLesson.value).toBeNull()
    expect(lessons.isLoading.value).toBe(true)
    expect(mockLesson).toHaveBeenLastCalledWith('c1')

    pending.resolve(makeLesson('c1', 'Cạm bẫy'))
    await flush()
    expect(lessons.activeLesson.value?.id).toBe('c1')
    expect(lessons.isLoading.value).toBe(false)
    expect(lessons.errorMessage.value).toBe('')
  })

  it('ignores a late response from the previously selected lesson', async () => {
    const first = deferred<Lesson>()
    mockLesson.mockReturnValueOnce(first.promise)
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()
    expect(mockLesson).toHaveBeenCalledWith('k2')

    const second = deferred<Lesson>()
    mockLesson.mockReturnValueOnce(second.promise)
    lessons.selectLesson('c1')
    await nextTick()
    expect(lessons.activeLessonId.value).toBe('c1')

    second.resolve(makeLesson('c1', 'Cạm bẫy'))
    await flush()
    expect(lessons.activeLesson.value?.id).toBe('c1')

    first.resolve(makeLesson('k2'))
    await flush()
    expect(lessons.activeLessonId.value).toBe('c1')
    expect(lessons.activeLesson.value?.id).toBe('c1')
    expect(lessons.isLoading.value).toBe(false)
  })

  it('ignores a late error from a previous selection and clears the lesson for a current error', async () => {
    const first = deferred<Lesson>()
    mockLesson.mockReturnValueOnce(first.promise)
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()

    const second = deferred<Lesson>()
    mockLesson.mockReturnValueOnce(second.promise)
    lessons.selectLesson('c1')
    await nextTick()

    first.reject(new Error('old error'))
    await flush()
    expect(lessons.errorMessage.value).toBe('')
    expect(lessons.isLoading.value).toBe(true)

    second.reject(new Error('new error'))
    await flush()
    expect(lessons.errorMessage.value).toBe('new error')
    expect(lessons.activeLesson.value).toBeNull()
    expect(lessons.isLoading.value).toBe(false)

    mockLesson.mockRejectedValueOnce('plain failure')
    lessons.selectLesson('k1')
    await nextTick()
    await flush()
    expect(lessons.errorMessage.value).toBe('Không thể tải bài học.')
    expect(lessons.activeLesson.value).toBeNull()
  })

  it('follows browser Back/Forward via popstate and ignores unknown ids', async () => {
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()
    await flush()
    expect(lessons.activeLesson.value?.id).toBe('k2')

    window.history.pushState({}, '', '/lessons/m1')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(lessons.activeLessonId.value).toBe('m1')
    expect(lessons.activeCategory.value).toBe('Trung cuộc')
    await nextTick()
    await flush()
    expect(lessons.activeLesson.value?.id).toBe('m1')

    mockLesson.mockClear()
    window.history.pushState({}, '', '/lessons/not-in-catalog')
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(lessons.activeLessonId.value).toBe('m1')
    expect(mockLesson).not.toHaveBeenCalled()
  })

  it('toggles category expansion without mutating the previous Set', async () => {
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()
    const before = lessons.isCategoryExpanded('Khác')
    expect(before).toBe(false)
    lessons.toggleCategory('Khác')
    expect(lessons.isCategoryExpanded('Khác')).toBe(true)
    lessons.toggleCategory('Khác')
    expect(lessons.isCategoryExpanded('Khác')).toBe(false)
    expect(lessons.isCategoryExpanded('Khai cuộc')).toBe(true)
  })

  it('removes the popstate listener when its scope is disposed', async () => {
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()
    await flush()
    const current = lessons.activeLessonId.value
    window.history.pushState({}, '', '/lessons/c1')
    scope?.stop()
    scope = null
    window.dispatchEvent(new PopStateEvent('popstate'))
    expect(lessons.activeLessonId.value).toBe(current)
  })

  it('selectLesson ignores an empty id', async () => {
    const lessons = createLessons()
    await lessons.loadCatalog()
    await nextTick()
    const current = lessons.activeLessonId.value
    lessons.selectLesson('')
    expect(lessons.activeLessonId.value).toBe(current)
  })
})
