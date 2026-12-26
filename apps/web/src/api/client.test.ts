import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const BASE = 'http://127.0.0.1:8090'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ETag: '"etag-1"', 'X-Data-Version': 'v1' },
  })
}

async function setup(body: unknown = { ok: true }) {
  vi.resetModules()
  const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse(body)))
  vi.stubGlobal('fetch', fetchMock)
  const client = await import('./client')
  return { client, fetchMock }
}

describe('api client request contracts', () => {
  beforeEach(() => {
    sessionStorage.clear()
    vi.useRealTimers()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('fetchCategories uses GET and persists the result', async () => {
    const { client, fetchMock } = await setup(['Khai cuộc'])
    await expect(client.fetchCategories()).resolves.toEqual(['Khai cuộc'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${BASE}/api/categories`)
    expect(init.headers).toBeInstanceOf(Headers)
    expect(sessionStorage.getItem('co-tuong-wiki:api:GET /api/categories ')).toContain('Khai cuộc')

    await expect(client.fetchCategories()).resolves.toEqual(['Khai cuộc'])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('fetchLessons builds the category query and fetches without it when empty', async () => {
    const { client, fetchMock } = await setup([])
    await client.fetchLessons()
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/api/lessons`)
    await client.fetchLessons('Khai cuộc')
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/api/lessons?category=Khai+cu%E1%BB%99c`)
  })

  it('fetchLesson encodes the id and caches per id', async () => {
    const { client, fetchMock } = await setup({ id: 'a/b c', lines: [] })
    await expect(client.fetchLesson('a/b c')).resolves.toEqual({ id: 'a/b c', lines: [] })
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/api/lessons/a%2Fb%20c`)
    await client.fetchLesson('a/b c')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await client.fetchLesson('other')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('fetchCombinedLesson requests the combined overview', async () => {
    const { client, fetchMock } = await setup({ id: 'combined', lines: [] })
    await expect(client.fetchCombinedLesson()).resolves.toEqual({ id: 'combined', lines: [] })
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/api/combined-lesson`)
  })

  it('fetchCombinedLineMoves clamps from and encodes line id and limit', async () => {
    const { client, fetchMock } = await setup({ lineId: 'line/a', moves: [], totalMoves: 0, from: 0 })
    await client.fetchCombinedLineMoves('line/a', -4, 7)
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/api/combined-lesson/lines/line%2Fa/moves?from=0&limit=7`)
    await client.fetchCombinedLineMoves('line-b', 3)
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/api/combined-lesson/lines/line-b/moves?from=3&limit=12`)
  })

  it('fetchCombinedStepMoves clamps from and includes optional phase', async () => {
    const { client, fetchMock } = await setup({ from: 0, limit: 2, lines: [] })
    await client.fetchCombinedStepMoves(-2, 2)
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/api/combined-lesson/moves?from=0&limit=2`)
    await client.fetchCombinedStepMoves(1, 3, 'endgame')
    expect(fetchMock.mock.calls[1][0]).toBe(`${BASE}/api/combined-lesson/moves?from=1&limit=3&phase=endgame`)
  })

  it('fetchCombinedNextSteps posts normalized JSON and caches by canonical body', async () => {
    const { client, fetchMock } = await setup({ from: 0, limit: 1, lines: [] })
    const move = {
      id: 'm',
      side: 'red' as const,
      from: { file: 1, rank: 1 },
      to: { file: 1, rank: 2 },
      comment: '',
    }
    const request = { phase: 'opening' as const, initialFen: 'fen', from: -3, limit: 4, prefix: [move] }
    await client.fetchCombinedNextSteps(request)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${BASE}/api/combined-lesson/next-steps`)
    expect(init.method).toBe('POST')
    expect(init.headers).toBeInstanceOf(Headers)
    expect((init.headers as Headers).get('Content-Type')).toBe('application/json')
    expect(JSON.parse(init.body as string)).toEqual({ ...request, from: 0, limit: 4 })
    await client.fetchCombinedNextSteps(request)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('fetchCombinedNextSteps defaults limit to 1', async () => {
    const { client, fetchMock } = await setup({ from: 0, limit: 1, lines: [] })
    await client.fetchCombinedNextSteps({ phase: 'opening', initialFen: 'fen', from: 2, prefix: [] })
    const init = fetchMock.mock.calls[0][1] as RequestInit
    expect(JSON.parse(init.body as string)).toMatchObject({ from: 2, limit: 1 })
  })

  it('analyzePosition posts JSON, forwards the abort signal and caches by input', async () => {
    const { client, fetchMock } = await setup({
      fen: 'fen',
      score: { cp: 1, perspective: 'red' },
      principalVariation: [],
    })
    const controller = new AbortController()
    const nextMove = {
      id: 'm',
      side: 'red' as const,
      from: { file: 1, rank: 1 },
      to: { file: 1, rank: 2 },
      comment: '',
    }
    const input = { fen: 'fen', sideToMove: 'red' as const, nextMove }
    await client.analyzePosition(input, controller.signal)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${BASE}/api/analyze`)
    expect(init.method).toBe('POST')
    expect(init.signal).toBe(controller.signal)
    expect(JSON.parse(init.body as string)).toEqual(input)
    // A signal request is not shared through the in-flight map, but it is cached after succeeding.
    await client.analyzePosition(input)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await client.analyzePosition({ ...input, fen: 'other' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('evaluateLine posts the request and caches identical evaluations', async () => {
    const { client, fetchMock } = await setup({ engine: 'pikafish', plies: [] })
    const request = {
      openingFen: 'fen',
      plies: [{ ply: 0, fen: 'fen', sideToMove: 'red' as const }],
    }
    await expect(client.evaluateLine(request)).resolves.toEqual({ engine: 'pikafish', plies: [] })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(`${BASE}/api/line-evaluation`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual(request)
    await client.evaluateLine(request)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('fetchOpeningBook encodes the fen and caches per fen', async () => {
    const { client, fetchMock } = await setup({ available: true, fen: 'a b', moves: [], visits: 0 })
    const fen = 'rnbakabnr/9/1c5c1 w - - 0 1'
    await expect(client.fetchOpeningBook(fen)).resolves.toMatchObject({ available: true })
    expect(fetchMock.mock.calls[0][0]).toBe(`${BASE}/api/opening?fen=${encodeURIComponent(fen)}`)
    await client.fetchOpeningBook(fen)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('propagates API error messages', async () => {
    vi.resetModules()
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ error: 'boom' }), { status: 500 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = await import('./client')
    await expect(client.fetchLesson('missing')).rejects.toThrow('boom')
  })
})
