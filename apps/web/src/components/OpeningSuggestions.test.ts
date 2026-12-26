import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpeningBookResponse } from '../api/types'
import { initialBoard } from '../core/xiangqi'
import { boardToXiangqiFen } from '../engine/fen'
import { deferred, flushPromises } from '../test/fixtures'

vi.mock('../api/client', () => ({
  fetchOpeningBook: vi.fn(),
}))

import { fetchOpeningBook } from '../api/client'
import OpeningSuggestions from './OpeningSuggestions.vue'

const mockFetch = vi.mocked(fetchOpeningBook)

function response(overrides: Partial<OpeningBookResponse> = {}): OpeningBookResponse {
  return {
    available: true,
    fen: 'fen',
    visits: 100,
    moves: [
      {
        move: '7,7->4,7',
        notation: 'Pháo 2 bình 5',
        name: 'Pháo đầu (中央炮)',
        frequency: 60,
        popularity: 0.6,
      },
      { move: '7,7->6,7', notation: 'Xe 2 bình 3', name: 'Plain name', frequency: 30, popularity: 0.3 },
      { move: '7,7->5,7', notation: 'Hiếm', name: '', frequency: 1, popularity: 0.002 },
      ...Array.from({ length: 6 }, (_, index) => ({
        move: `1,${index}->2,${index}`,
        notation: `Move ${index}`,
        name: '',
        frequency: 1,
        popularity: 0.01,
      })),
    ],
    ...overrides,
  }
}

describe('OpeningSuggestions', () => {
  beforeEach(() => {
    mockFetch.mockReset()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows the loading state, then lists popular moves and emits a parsed selection', async () => {
    const pending = deferred<OpeningBookResponse>()
    mockFetch.mockReturnValueOnce(pending.promise)
    const wrapper = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 0, openingDepth: 8 },
    })
    expect(wrapper.text()).toContain('Đang tra cứu…')
    expect(wrapper.find('.opening-suggestions-placeholder').text()).toContain('Đang tra cứu')
    const expectedFen = boardToXiangqiFen(initialBoard, 'red', 1)
    expect(mockFetch).toHaveBeenCalledWith(expectedFen)

    pending.resolve(response())
    await flushPromises()
    expect(wrapper.text()).toContain('100')
    expect(wrapper.text()).toContain('97 nước đi cùng vị trí')
    const items = wrapper.findAll('.opening-suggestion')
    expect(items).toHaveLength(6)
    expect(items[0].classes()).toContain('is-popular')
    expect(items[0].text()).toContain('Pháo 2 bình 5')
    expect(items[0].text()).toContain('Pháo đầu')
    expect(items[0].text()).toContain('中央炮')
    expect(items[0].text()).toContain('60%')
    expect(items[1].text()).toContain('Plain name')
    expect(items[1].classes()).not.toContain('is-popular')
    expect(wrapper.text()).not.toContain('Hiếm')
    expect(wrapper.text()).toContain('Move 3')
    expect(wrapper.text()).not.toContain('Move 4')

    await items[0].find('button').trigger('click')
    expect(wrapper.emitted('selectMove')?.[0]).toEqual([
      {
        from: { file: 7, rank: 7 },
        to: { file: 4, rank: 7 },
        notation: 'Pháo 2 bình 5',
      },
    ])

    mockFetch.mockResolvedValueOnce(response())
    const invalid = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 0, openingDepth: 8 },
    })
    await flushPromises()
    mockFetch.mockResolvedValueOnce(
      response({
        moves: [{ move: 'broken-key', notation: 'Bad', name: '', frequency: 1, popularity: 1 }],
      }),
    )
    await invalid.setProps({ ply: 2 })
    await flushPromises()
    await invalid.find('.opening-suggestion button').trigger('click')
    expect(invalid.emitted('selectMove')).toBeUndefined()
    wrapper.unmount()
    invalid.unmount()
  })

  it('shows empty and error states and hides the header outside the opening depth', async () => {
    mockFetch.mockResolvedValueOnce(response({ available: false, moves: [] }))
    const unavailable = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 0, openingDepth: 8 },
    })
    await flushPromises()
    expect(unavailable.text()).toContain('Chưa có dữ liệu opening book cho vị trí này.')
    unavailable.unmount()

    mockFetch.mockResolvedValueOnce(response({ available: true, moves: [] }))
    const noMoves = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 0, openingDepth: 8 },
    })
    await flushPromises()
    expect(noMoves.text()).toContain('Chưa có dữ liệu opening book cho vị trí này.')
    noMoves.unmount()

    mockFetch.mockRejectedValueOnce(new Error('book offline'))
    const failed = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 0, openingDepth: 8 },
    })
    await flushPromises()
    expect(failed.find('.opening-suggestions-placeholder.error').text()).toBe('book offline')
    failed.unmount()

    mockFetch.mockRejectedValueOnce('raw')
    const failedRaw = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 0, openingDepth: 8 },
    })
    await flushPromises()
    expect(failedRaw.find('.opening-suggestions-placeholder.error').text()).toBe(
      'Không thể tra cứu opening book.',
    )
    failedRaw.unmount()

    mockFetch.mockResolvedValue(response())
    const beyond = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 9, openingDepth: 8 },
    })
    await flushPromises()
    expect(beyond.find('.opening-suggestions').exists()).toBe(false)
    await beyond.setProps({ openingDepth: 0, ply: 0 })
    expect(beyond.find('.opening-suggestions').exists()).toBe(false)
    beyond.unmount()
  })

  it('ignores a late response from the previous position after the board changes', async () => {
    const first = deferred<OpeningBookResponse>()
    const second = deferred<OpeningBookResponse>()
    mockFetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 0, openingDepth: 8 },
    })
    expect(wrapper.find('.opening-suggestions-placeholder').text()).toContain('Đang tra cứu')

    await wrapper.setProps({ sideToMove: 'black' })
    expect(mockFetch).toHaveBeenCalledTimes(2)
    expect(mockFetch.mock.calls[1][0]).toBe(boardToXiangqiFen(initialBoard, 'black', 1))

    // The new position's response arrives first and is displayed.
    second.resolve(
      response({
        moves: [{ move: '7,7->4,7', notation: 'New position move', name: '', frequency: 1, popularity: 1 }],
      }),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('New position move')

    // The old position's response and error arriving late must not replace it.
    first.resolve(
      response({
        moves: [{ move: '7,7->4,7', notation: 'Stale position move', name: '', frequency: 1, popularity: 1 }],
      }),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('New position move')
    expect(wrapper.text()).not.toContain('Stale position move')

    const third = deferred<OpeningBookResponse>()
    const fourth = deferred<OpeningBookResponse>()
    mockFetch.mockReturnValueOnce(third.promise).mockReturnValueOnce(fourth.promise)
    await wrapper.setProps({ ply: 2 })
    await wrapper.setProps({ ply: 4 })
    fourth.resolve(
      response({
        moves: [{ move: '7,7->4,7', notation: 'Latest move', name: '', frequency: 1, popularity: 1 }],
      }),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('Latest move')
    third.reject(new Error('stale failure'))
    await flushPromises()
    expect(wrapper.text()).toContain('Latest move')
    expect(wrapper.find('.opening-suggestions-placeholder.error').exists()).toBe(false)
    wrapper.unmount()
  })

  it('does not display an older response that arrives while the newer request is still pending', async () => {
    const first = deferred<OpeningBookResponse>()
    const second = deferred<OpeningBookResponse>()
    mockFetch.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const wrapper = mount(OpeningSuggestions, {
      props: { board: initialBoard, sideToMove: 'red', ply: 0, openingDepth: 8 },
    })
    await wrapper.setProps({ sideToMove: 'black' })
    first.resolve(
      response({
        moves: [{ move: '7,7->4,7', notation: 'Stale move', name: '', frequency: 1, popularity: 1 }],
      }),
    )
    await flushPromises()
    expect(wrapper.text()).not.toContain('Stale move')
    expect(wrapper.text()).toContain('Đang tra cứu…')
    second.resolve(
      response({
        moves: [{ move: '7,7->4,7', notation: 'Fresh move', name: '', frequency: 1, popularity: 1 }],
      }),
    )
    await flushPromises()
    expect(wrapper.text()).toContain('Fresh move')
    wrapper.unmount()
  })
})
