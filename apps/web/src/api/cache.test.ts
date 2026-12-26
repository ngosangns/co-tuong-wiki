import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiCacheKey, cachedJSON, stableJSONStringify } from './cache'

let keyCounter = 0
function uniqueKey(label: string) {
  keyCounter += 1
  return `${label}-${keyCounter}`
}

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers)
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { ...init, headers })
}

describe('apiCacheKey and stableJSONStringify', () => {
  it('canonicalizes object key order recursively and keeps array order', () => {
    expect(stableJSONStringify({ b: 1, a: 2 })).toBe(stableJSONStringify({ a: 2, b: 1 }))
    expect(stableJSONStringify({ x: { d: 1, c: 2 }, list: [2, 1] })).toBe('{"list":[2,1],"x":{"c":2,"d":1}}')
    expect(stableJSONStringify([2, 1])).not.toBe(stableJSONStringify([1, 2]))
    expect(stableJSONStringify({ a: undefined, b: 1 })).toBe('{"b":1}')
    expect(stableJSONStringify({ a: [undefined, 1] })).toBe('{"a":[null,1]}')
    expect(stableJSONStringify(1)).toBe('1')
    expect(stableJSONStringify('x')).toBe('"x"')
    expect(stableJSONStringify(null)).toBe('null')
  })

  it('builds method/path/body keys', () => {
    expect(apiCacheKey('get', '/api/lessons')).toBe('GET /api/lessons ')
    expect(apiCacheKey('POST', '/api/analyze', { fen: 'x', depth: 1 })).toBe(
      apiCacheKey('post', '/api/analyze', { depth: 1, fen: 'x' }),
    )
    expect(apiCacheKey('POST', '/api/analyze', { depth: 1 })).not.toBe(
      apiCacheKey('POST', '/api/analyze', { depth: 2 }),
    )
  })
})

describe('cachedJSON', () => {
  beforeEach(() => {
    vi.useRealTimers()
    sessionStorage.clear()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('caches a successful response in memory until the TTL expires', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ value: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    const key = uniqueKey('ttl')

    await expect(cachedJSON('/api/x', undefined, { key, ttlMs: 1000 })).resolves.toEqual({ value: 1 })
    await expect(cachedJSON('/api/x', undefined, { key, ttlMs: 1000 })).resolves.toEqual({ value: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(1001)
    fetchMock.mockResolvedValueOnce(jsonResponse({ value: 2 }))
    await expect(cachedJSON('/api/x', undefined, { key, ttlMs: 1000 })).resolves.toEqual({ value: 2 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('revalidates with If-None-Match and reuses the cached body on 304', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ value: 'a' }, { headers: { ETag: '"v1"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
    vi.stubGlobal('fetch', fetchMock)
    const key = uniqueKey('etag')

    await expect(
      cachedJSON('/api/etag', { headers: { Accept: 'application/json' } }, { key, ttlMs: 1000 }),
    ).resolves.toEqual({ value: 'a' })
    expect(fetchMock.mock.calls[0][1].headers.get('Accept')).toBe('application/json')

    vi.advanceTimersByTime(1001)
    await expect(cachedJSON('/api/etag', undefined, { key, ttlMs: 1000 })).resolves.toEqual({ value: 'a' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][1].headers.get('If-None-Match')).toBe('"v1"')

    // The refreshed TTL keeps serving from cache without another request.
    await expect(cachedJSON('/api/etag', undefined, { key, ttlMs: 1000 })).resolves.toEqual({ value: 'a' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('sets Content-Type for JSON bodies unless the caller provided one', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({ ok: true })))
    vi.stubGlobal('fetch', fetchMock)

    await cachedJSON('/api/post', { method: 'POST', body: '{"a":1}' }, { key: uniqueKey('ct') })
    expect(fetchMock.mock.calls[0][1].headers.get('Content-Type')).toBe('application/json')

    await cachedJSON(
      '/api/post',
      { method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'text/plain' } },
      { key: uniqueKey('ct2') },
    )
    expect(fetchMock.mock.calls[1][1].headers.get('Content-Type')).toBe('text/plain')
  })

  it('deduplicates concurrent requests for the same cache key', async () => {
    let resolveFetch: (value: Response) => void = () => {}
    const fetchMock = vi.fn().mockReturnValue(
      new Promise<Response>((resolve) => {
        resolveFetch = resolve
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const key = uniqueKey('singleflight')

    const first = cachedJSON('/api/slow', undefined, { key, ttlMs: 1000 })
    const second = cachedJSON('/api/slow', undefined, { key, ttlMs: 1000 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    resolveFetch(jsonResponse({ shared: true }))
    await expect(Promise.all([first, second])).resolves.toEqual([{ shared: true }, { shared: true }])

    const third = cachedJSON('/api/slow', undefined, { key, ttlMs: 1000 })
    await expect(third).resolves.toEqual({ shared: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not deduplicate or share abort-signal requests through the in-flight map', async () => {
    let calls = 0
    const fetchMock = vi.fn().mockImplementation(() => {
      calls += 1
      const call = calls
      return Promise.resolve(jsonResponse({ call }))
    })
    vi.stubGlobal('fetch', fetchMock)
    const key = uniqueKey('signal')
    const controller = new AbortController()

    const signalRequest = cachedJSON('/api/sig', { signal: controller.signal }, { key, ttlMs: 1000 })
    const normalRequest = cachedJSON('/api/sig', undefined, { key, ttlMs: 1000 })
    await expect(signalRequest).resolves.toEqual({ call: 1 })
    await expect(normalRequest).resolves.toEqual({ call: 2 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('derives readable error messages from JSON and text bodies and retries after failure', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ error: 'bad request' }, { status: 400 }))
      .mockResolvedValueOnce(jsonResponse({ message: 'nope' }, { status: 422 }))
      .mockResolvedValueOnce(new Response('plain failure', { status: 500 }))
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockResolvedValueOnce(jsonResponse({ data: 1 }))
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce(jsonResponse({ data: 2 }))
    vi.stubGlobal('fetch', fetchMock)
    const key = uniqueKey('errors')

    await expect(cachedJSON('/api/e', undefined, { key, ttlMs: 60000 })).rejects.toThrow('bad request')
    await expect(cachedJSON('/api/e', undefined, { key, ttlMs: 60000 })).rejects.toThrow('nope')
    await expect(cachedJSON('/api/e', undefined, { key, ttlMs: 60000 })).rejects.toThrow('plain failure')
    await expect(cachedJSON('/api/e', undefined, { key, ttlMs: 60000 })).rejects.toThrow(
      'Request failed with 503',
    )
    await expect(cachedJSON('/api/e', undefined, { key, ttlMs: 60000 })).resolves.toEqual({ data: 1 })
    // The failed calls did not poison the cache, and the successful one is cached.
    await expect(cachedJSON('/api/e', undefined, { key, ttlMs: 60000 })).resolves.toEqual({ data: 1 })
    // A network rejection is not cached; the following call retries.
    const netKey = uniqueKey('net')
    await expect(cachedJSON('/api/f', undefined, { key: netKey })).rejects.toThrow('network down')
    await expect(cachedJSON('/api/f', undefined, { key: netKey })).resolves.toEqual({ data: 2 })
  })

  it('clears the in-flight entry when fetch rejects so the next caller retries', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(jsonResponse({ back: true }))
    vi.stubGlobal('fetch', fetchMock)
    const key = uniqueKey('retry')
    await expect(cachedJSON('/api/r', undefined, { key })).rejects.toThrow('offline')
    await expect(cachedJSON('/api/r', undefined, { key })).resolves.toEqual({ back: true })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('persists to sessionStorage and reads back after a module reload', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ persisted: true }))
    vi.stubGlobal('fetch', fetchMock)
    const key = uniqueKey('persist')
    await expect(cachedJSON('/api/p', undefined, { key, persist: true, ttlMs: 60_000 })).resolves.toEqual({
      persisted: true,
    })
    expect(sessionStorage.getItem(`co-tuong-wiki:api:${key}`)).toContain('persisted')

    vi.resetModules()
    const freshModule = await import('./cache')
    vi.stubGlobal('fetch', fetchMock)
    const value = await freshModule.cachedJSON('/api/p', undefined, { key, persist: true, ttlMs: 60_000 })
    expect(value).toEqual({ persisted: true })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('ignores corrupt sessionStorage entries and survives storage write failures', async () => {
    const key = uniqueKey('corrupt')
    sessionStorage.setItem(`co-tuong-wiki:api:${key}`, '{bad')
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse({ ok: 1 })))
    vi.stubGlobal('fetch', fetchMock)
    await expect(cachedJSON('/api/c', undefined, { key, persist: true, ttlMs: 1000 })).resolves.toEqual({
      ok: 1,
    })

    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const key2 = uniqueKey('quota')
    await expect(cachedJSON('/api/q', undefined, { key: key2, persist: true, ttlMs: 1000 })).resolves.toEqual(
      { ok: 1 },
    )
    // Memory cache still serves the value even though sessionStorage rejected it.
    fetchMock.mockClear()
    await expect(cachedJSON('/api/q', undefined, { key: key2, persist: true, ttlMs: 1000 })).resolves.toEqual(
      { ok: 1 },
    )
    expect(fetchMock).not.toHaveBeenCalled()
    setItem.mockRestore()
  })

  it('returns undefined for empty bodies and errors on unsolicited 304 responses', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response('', { status: 304 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(cachedJSON('/api/304', undefined, { key: uniqueKey('304') })).rejects.toThrow('304')

    fetchMock.mockResolvedValueOnce(new Response('', { status: 200 }))
    await expect(cachedJSON('/api/empty', undefined, { key: uniqueKey('empty') })).resolves.toBeUndefined()
  })

  it('works without a cache key', async () => {
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(jsonResponse([1, 2])))
    vi.stubGlobal('fetch', fetchMock)
    await expect(cachedJSON('/api/no-key')).resolves.toEqual([1, 2])
    await expect(cachedJSON('/api/no-key')).resolves.toEqual([1, 2])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
