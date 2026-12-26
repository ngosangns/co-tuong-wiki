import type { Lesson, LessonLine, LessonSummary } from '../api/types'
import type { LessonMove } from '../core/xiangqi'

export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

export function flushPromises() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

export function makeMove(id: string, overrides: Partial<LessonMove> = {}): LessonMove {
  return {
    id,
    side: 'red',
    from: { file: 7, rank: 7 },
    to: { file: 4, rank: 7 },
    comment: `comment ${id}`,
    ...overrides,
  }
}

export function sampleLines(id = 'lesson'): LessonLine[] {
  return [
    {
      id: `${id}-a`,
      title: `Line A ${id}`,
      moves: [
        makeMove(`${id}-a1`, { comment: `a1 comment ${id}` }),
        makeMove(`${id}-a2`, {
          side: 'black',
          from: { file: 7, rank: 0 },
          to: { file: 6, rank: 2 },
          comment: `a2 comment ${id}`,
        }),
        makeMove(`${id}-a3`, {
          from: { file: 7, rank: 9 },
          to: { file: 6, rank: 7 },
          comment: `a3 comment ${id}`,
        }),
      ],
    },
    {
      id: `${id}-b`,
      title: `Line B ${id}`,
      moves: [
        makeMove(`${id}-b1`, { comment: `b1 comment ${id}` }),
        makeMove(`${id}-b2`, {
          side: 'black',
          from: { file: 1, rank: 0 },
          to: { file: 2, rank: 2 },
          comment: `b2 comment ${id}`,
        }),
      ],
    },
  ]
}

export function sampleLesson(id = 'lesson', overrides: Partial<Lesson> = {}): Lesson {
  return {
    id,
    title: `Lesson ${id}`,
    category: 'Khai cuộc',
    difficulty: 'Nhập môn',
    lines: sampleLines(id),
    choice: {
      prompt: 'Chọn nước đi đúng',
      options: [
        { moveId: `${id}-a1`, label: `Option A1 ${id}`, verdict: 'correct', feedback: `Correct ${id}` },
        { moveId: `${id}-b1`, label: `Option B1 ${id}`, verdict: 'danger', feedback: `Danger ${id}` },
      ],
    },
    ...overrides,
  }
}

export function sampleSummaries(): LessonSummary[] {
  return [
    { id: 'lesson-a', title: 'Lesson A', category: 'Khai cuộc', difficulty: 'Nhập môn' },
    { id: 'lesson-b', title: 'Lesson B', category: 'Khai cuộc', difficulty: 'Cơ bản' },
    { id: 'lesson-c', title: 'Lesson C', category: 'Trung cuộc', difficulty: 'Nâng cao' },
  ]
}

export function evaluationFixture(overrides: Record<string, unknown> = {}) {
  return {
    fen: 'fen',
    sideToMove: 'red' as const,
    score: { cp: 120, perspective: 'red' as const },
    bestMove: {
      from: { file: 7, rank: 7 },
      to: { file: 4, rank: 7 },
      notation: 'h2e2',
      score: 120,
    },
    principalVariation: [],
    depth: 8,
    source: 'uci' as const,
    status: 'ready' as const,
    ...overrides,
  }
}

export function evaluationPliesFixture() {
  return {
    engine: 'pikafish' as const,
    plies: [
      {
        ply: 0,
        fen: 'fen0',
        sideToMove: 'red' as const,
        cp: 10,
        perspective: 'red' as const,
        bestMove: 'h2e2',
        bestScore: 80,
        pv: ['h2e2'],
        depth: 6,
        status: 'ok' as const,
        cpLoss: 0,
        classification: 'best' as const,
      },
      {
        ply: 1,
        fen: 'fen1',
        sideToMove: 'black' as const,
        cp: 20,
        perspective: 'red' as const,
        bestMove: 'b9c7',
        pv: ['b9c7'],
        depth: 5,
        status: 'ok' as const,
        cpLoss: 60,
        classification: 'good' as const,
      },
      {
        ply: 2,
        fen: 'fen2',
        sideToMove: 'red' as const,
        cp: 0,
        perspective: 'red' as const,
        pv: [],
        depth: 4,
        status: 'ok' as const,
      },
    ],
  }
}

export function searchParameters() {
  return {
    categories: ['Khai cuộc', 'Trung cuộc'],
    summaries: sampleSummaries(),
    lessons: {
      'lesson-a': sampleLesson('lesson-a'),
      'lesson-b': sampleLesson('lesson-b', {
        title: 'Lesson B',
        lines: sampleLines('lesson-b'),
        category: 'Khai cuộc',
      }),
      'lesson-c': sampleLesson('lesson-c', {
        title: 'Lesson C',
        lines: sampleLines('lesson-c'),
        category: 'Trung cuộc',
      }),
    } as Record<string, Lesson>,
  }
}
