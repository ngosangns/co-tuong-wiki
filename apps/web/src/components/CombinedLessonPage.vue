<script setup lang="ts">
import { PhCaretLeft, PhCaretRight } from '@phosphor-icons/vue'
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { fetchCombinedLesson, fetchCombinedNextSteps } from '../api/client'
import type { Lesson, LessonLine, LessonPhase } from '../api/types'
import { useLessonPlayer } from '../composables/useLessonPlayer'
import { useMoveEvaluation } from '../composables/useMoveEvaluation'
import type { LessonMove } from '../core/xiangqi'
import { lineStartKey, moveSignature, nextMoveTargetsForActiveNode } from '../core/movePreview'
import EvaluationPanel from './EvaluationPanel.vue'
import MoveBreadcrumb from './MoveBreadcrumb.vue'
import MoveGraph from './MoveGraph.vue'
import MoveMinimap from './MoveMinimap.vue'
import XiangqiBoard from './XiangqiBoard.vue'
import Tabs from './ui/tabs.vue'
import TabsList from './ui/tabs-list.vue'
import TabsTrigger from './ui/tabs-trigger.vue'
import TabsContent from './ui/tabs-content.vue'

const emptyLesson: Lesson = {
  id: '',
  title: 'Tổng hợp toàn bộ lesson',
  category: 'Tổng hợp',
  difficulty: 'Tất cả',
  lines: [],
  choice: {
    prompt: '',
    options: [],
  },
}

const lesson = ref<Lesson>(emptyLesson)
const isLoading = ref(true)
const errorMessage = ref('')
const loadingKeys = ref<Record<string, boolean>>({})
const selectedPhase = ref<LessonPhase>('opening')
const player = useLessonPlayer(lesson)
const moveEvaluation = useMoveEvaluation(player)

const phases: Array<{ id: LessonPhase; title: string }> = [
  { id: 'opening', title: 'Khai cuộc' },
  { id: 'middlegame', title: 'Trung cuộc' },
  { id: 'endgame', title: 'Tàn cuộc' },
]

const phaseSections = computed(() =>
  phases
    .map((phase) => ({
      ...phase,
      lines: lesson.value.lines.filter((line) => line.phase === phase.id),
    }))
    .filter((phase) => phase.lines.length > 0),
)
const activePhase = computed(() => linePhase(player.activeLineId.value))
const selectedPhaseSection = computed(
  () => phaseSections.value.find((section) => section.id === selectedPhase.value) ?? phaseSections.value[0],
)
const activeMovePrefix = computed(() =>
  player.activeMoves.value.slice(0, player.activeMoveIndex.value).map(moveSignature),
)
const activeStartKey = computed(() => {
  const activeLine = player.activeLine.value
  return activeLine ? startKeyForLine(activeLine) : ''
})
const activeNodeLines = computed(() => {
  const section = phaseSections.value.find((item) => item.id === activePhase.value)
  if (!section || !activeStartKey.value) return []

  return section.lines.filter(
    (line) => startKeyForLine(line) === activeStartKey.value && lineMatchesActivePrefix(line),
  )
})
const nextMoveTargets = computed(() =>
  nextMoveTargetsForActiveNode({
    lines: activeNodeLines.value,
    activeLine: player.activeLine.value,
    activeMoveIndex: player.activeMoveIndex.value,
    lessonInitialFen: lesson.value.initialFen,
  }),
)
const nextMovePreviews = computed(() => nextMoveTargets.value.map((target) => target.move))
const nextGraphChoices = computed(() => new Set(nextMovePreviews.value.map(moveSignature)))
const activeMoveComment = computed(() => player.currentMove.value?.comment ?? '')
const activeNodeRequestKey = computed(() =>
  [
    activePhase.value,
    activeStartKey.value,
    player.activeMoveIndex.value,
    activeMovePrefix.value.join(';'),
  ].join('|'),
)
const canGoPrevious = computed(() => player.activeMoveIndex.value > 0)
const canGoNext = computed(
  () => !loadingKeys.value[activeNodeRequestKey.value] && nextGraphChoices.value.size === 1,
)

const activeMobileTab = ref<'board' | 'inspector' | 'graph'>('board')
const mobileTabs = [
  { id: 'board' as const, label: 'Bàn cờ' },
  { id: 'inspector' as const, label: 'Phân tích' },
  { id: 'graph' as const, label: 'Biến' },
]

function updateLineMoves(lineId: string, from: number, moves: LessonMove[], totalMoves: number) {
  const line = lesson.value.lines.find((item) => item.id === lineId)
  if (!line) return

  const nextMoves = (line.moves ?? []).slice()
  moves.forEach((move, index) => {
    nextMoves[from + index] = move
  })
  line.moves = nextMoves
  line.moveCount = totalMoves
}

function linePhase(lineId: string): LessonPhase {
  return lesson.value.lines.find((line) => line.id === lineId)?.phase ?? 'opening'
}

function startKeyForLine(line: LessonLine) {
  return lineStartKey(line, lesson.value.initialFen)
}

function lineMatchesActivePrefix(line: LessonLine) {
  const moves = line.moves ?? []
  return activeMovePrefix.value.every((signature, index) => {
    const move = moves[index]
    return move ? moveSignature(move) === signature : false
  })
}

async function ensureActiveNodeMoves(count: number) {
  const phase = activePhase.value
  const initialFen = activeStartKey.value
  const moveIndex = player.activeMoveIndex.value
  const prefix = player.activeMoves.value.slice(0, moveIndex)
  const key = activeNodeRequestKey.value
  const lines = activeNodeLines.value
  if (!lines.length || loadingKeys.value[key] || lines.every((line) => (line.moves?.length ?? 0) >= count))
    return

  loadingKeys.value = { ...loadingKeys.value, [key]: true }
  try {
    const window = await fetchCombinedNextSteps({
      phase,
      initialFen,
      from: moveIndex,
      limit: Math.max(1, count - moveIndex),
      prefix,
    })
    window.lines.forEach((line) => updateLineMoves(line.lineId, line.from, line.moves, line.totalMoves))
  } catch (error) {
    if (key === activeNodeRequestKey.value) {
      errorMessage.value = error instanceof Error ? error.message : 'Không thể tải nước tiếp theo.'
    }
  } finally {
    const next = { ...loadingKeys.value }
    delete next[key]
    loadingKeys.value = next
  }
}

async function selectPhase(phase: LessonPhase) {
  selectedPhase.value = phase
  const firstLine = phaseSections.value.find((section) => section.id === phase)?.lines[0]
  if (firstLine) {
    player.setLine(firstLine.id)
    player.goToMove(0)
    await ensureActiveNodeMoves(1)
  }
}

async function selectLine(lineId: string) {
  player.setLine(lineId)
  await ensureActiveNodeMoves(player.activeMoveIndex.value + 1)
}

async function goToGraphMove(lineId: string, index: number) {
  player.setLine(lineId)
  player.goToMove(index)
  await ensureActiveNodeMoves(index + 1)
}

async function goToPreviewMove(move: LessonMove) {
  const target = nextMoveTargets.value.find((item) => moveSignature(item.move) === moveSignature(move))
  if (!target) return

  await goToGraphMove(target.lineId, player.activeMoveIndex.value + 1)
}

async function goToPreviousStep() {
  if (!canGoPrevious.value) return
  player.previous()
}

async function goToNextStep() {
  await ensureActiveNodeMoves(player.activeMoveIndex.value + 1)
  if (!canGoNext.value) return
  player.next()
}

onMounted(async () => {
  try {
    const overview = await fetchCombinedLesson()
    lesson.value = overview
    await nextTick()
    await ensureActiveNodeMoves(1)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : 'Không thể tải lesson tổng hợp.'
  } finally {
    isLoading.value = false
  }
})

watch(activePhase, (phase) => {
  selectedPhase.value = phase
})

watch(
  () => [activePhase.value, player.activeMoveIndex.value] as const,
  ([, moveIndex]) => {
    void ensureActiveNodeMoves(moveIndex + 1)
  },
)
</script>

<template>
  <main class="combined-page">
    <div v-if="errorMessage || isLoading" class="app-status" role="status">
      {{ errorMessage || 'Đang tải lesson tổng hợp...' }}
    </div>

    <header class="mobile-header combined-mobile-header">
      <h2 class="mobile-lesson-title">{{ lesson.title }}</h2>
    </header>

    <section class="combined-breadcrumb-row" aria-label="Đường đi nước cờ hiện tại">
      <MoveBreadcrumb
        v-if="selectedPhaseSection"
        :lines="selectedPhaseSection.lines"
        :active-line-id="player.activeLineId.value"
        :active-move-index="player.activeMoveIndex.value"
        :initial-fen="lesson.initialFen"
        @select-move="goToGraphMove"
      />
    </section>

    <!-- Desktop sections: 2-col board+inspector on left, graph+minimap on right -->
    <section class="combined-board desktop-only" aria-label="Bàn cờ tổng hợp">
      <div class="combined-board-stage">
        <XiangqiBoard
          :board="player.board.value"
          :current-move="player.currentMove.value"
          :preview-moves="nextMovePreviews"
          @select-preview-move="goToPreviewMove"
          @swipe-left="goToNextStep"
          @swipe-right="goToPreviousStep"
        />
      </div>

      <div class="combined-board-controls">
        <div class="board-controls combined-step-controls" aria-label="Điều khiển nước đi tổng hợp">
          <button
            type="button"
            class="secondary-action"
            title="Previous step"
            aria-label="Previous step"
            :disabled="!canGoPrevious"
            @click="goToPreviousStep"
          >
            <PhCaretLeft :size="22" aria-hidden="true" />
            Previous step
          </button>
          <button
            type="button"
            class="primary-action"
            title="Next step"
            aria-label="Next step"
            :disabled="!canGoNext"
            @click="goToNextStep"
          >
            <PhCaretRight :size="20" aria-hidden="true" />
            Next step
          </button>
        </div>

        <EvaluationPanel
          compact
          :status="moveEvaluation.status.value"
          :board="player.board.value"
          :evaluation="moveEvaluation.evaluation.value"
          :next-move="moveEvaluation.nextMove.value"
          :error-message="moveEvaluation.errorMessage.value"
        />

        <section
          v-if="activeMoveComment"
          class="board-move-comment"
          aria-live="polite"
          aria-label="Nhận xét nước hiện tại"
        >
          <p>{{ activeMoveComment }}</p>
        </section>
      </div>
    </section>

    <section class="combined-graph desktop-only" aria-label="Cây nước đi tổng hợp">
      <MoveMinimap
        v-if="selectedPhaseSection"
        :lines="selectedPhaseSection.lines"
        :active-line-id="player.activeLineId.value"
        :active-move-index="player.activeMoveIndex.value"
        :initial-fen="lesson.initialFen"
        @select-move="goToGraphMove"
      />
      <MoveGraph
        v-if="selectedPhaseSection"
        :title="selectedPhaseSection.title"
        :lines="selectedPhaseSection.lines"
        :active-line-id="player.activeLineId.value"
        :active-move-index="player.activeMoveIndex.value"
        :initial-fen="lesson.initialFen"
        @select-line="selectLine"
        @select-move="goToGraphMove"
      >
        <template #toolbar="{ fit }">
          <div class="combined-graph-tabs" role="tablist" aria-label="Giai đoạn ván cờ">
            <button
              v-for="section in phaseSections"
              :key="section.id"
              type="button"
              class="combined-graph-tab"
              :class="{ active: selectedPhase === section.id, current: activePhase === section.id }"
              role="tab"
              :aria-selected="selectedPhase === section.id"
              @click="selectPhase(section.id)"
            >
              <span>{{ section.title }}</span>
              <small>{{ section.lines.length }} biến</small>
            </button>
          </div>

          <button
            type="button"
            class="graph-fit-button"
            title="Canh giữa graph"
            aria-label="Canh giữa graph"
            @click="fit"
          >
            Fit
          </button>
        </template>
      </MoveGraph>
    </section>

    <!-- Mobile tabs -->
    <Tabs v-model="activeMobileTab" class="mobile-only">
      <TabsList class="grid w-full grid-cols-3">
        <TabsTrigger v-for="tab in mobileTabs" :key="tab.id" :value="tab.id">
          {{ tab.label }}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="board" class="combined-board mobile-tab-panel" aria-label="Bàn cờ tổng hợp">
        <div class="combined-board-stage">
          <XiangqiBoard
            :board="player.board.value"
            :current-move="player.currentMove.value"
            :preview-moves="nextMovePreviews"
            @select-preview-move="goToPreviewMove"
            @swipe-left="goToNextStep"
            @swipe-right="goToPreviousStep"
          />
        </div>
      </TabsContent>

      <TabsContent
        value="inspector"
        class="combined-inspector mobile-tab-panel"
        aria-label="Phân tích và nhận xét"
      >
        <div class="board-controls combined-step-controls" aria-label="Điều khiển nước đi tổng hợp">
          <button
            type="button"
            class="secondary-action"
            title="Previous step"
            aria-label="Previous step"
            :disabled="!canGoPrevious"
            @click="goToPreviousStep"
          >
            <PhCaretLeft :size="22" aria-hidden="true" />
            Previous step
          </button>
          <button
            type="button"
            class="primary-action"
            title="Next step"
            aria-label="Next step"
            :disabled="!canGoNext"
            @click="goToNextStep"
          >
            <PhCaretRight :size="20" aria-hidden="true" />
            Next step
          </button>
        </div>

        <EvaluationPanel
          compact
          :status="moveEvaluation.status.value"
          :board="player.board.value"
          :evaluation="moveEvaluation.evaluation.value"
          :next-move="moveEvaluation.nextMove.value"
          :error-message="moveEvaluation.errorMessage.value"
        />

        <section
          v-if="activeMoveComment"
          class="board-move-comment"
          aria-live="polite"
          aria-label="Nhận xét nước hiện tại"
        >
          <p>{{ activeMoveComment }}</p>
        </section>
      </TabsContent>

      <TabsContent value="graph" class="combined-graph mobile-tab-panel" aria-label="Cây nước đi tổng hợp">
        <MoveGraph
          v-if="selectedPhaseSection"
          :title="selectedPhaseSection.title"
          :lines="selectedPhaseSection.lines"
          :active-line-id="player.activeLineId.value"
          :active-move-index="player.activeMoveIndex.value"
          :initial-fen="lesson.initialFen"
          @select-line="selectLine"
          @select-move="goToGraphMove"
        >
          <template #toolbar="{ fit }">
            <div class="combined-graph-tabs" role="tablist" aria-label="Giai đoạn ván cờ">
              <button
                v-for="section in phaseSections"
                :key="section.id"
                type="button"
                class="combined-graph-tab"
                :class="{ active: selectedPhase === section.id, current: activePhase === section.id }"
                role="tab"
                :aria-selected="selectedPhase === section.id"
                @click="selectPhase(section.id)"
              >
                <span>{{ section.title }}</span>
                <small>{{ section.lines.length }} biến</small>
              </button>
            </div>

            <button
              type="button"
              class="graph-fit-button"
              title="Canh giữa graph"
              aria-label="Canh giữa graph"
              @click="fit"
            >
              Fit
            </button>
          </template>
        </MoveGraph>
      </TabsContent>
    </Tabs>
  </main>
</template>
