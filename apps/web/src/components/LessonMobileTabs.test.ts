import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { describe, expect, it } from 'vitest'
import LessonMobileTabs from './LessonMobileTabs.vue'
import { sampleLesson } from '../test/fixtures'

const tabs = [
  { id: 'board' as const, label: 'Bàn cờ' },
  { id: 'graph' as const, label: 'Biến' },
  { id: 'info' as const, label: 'Lý thuyết' },
]

function mountTabs(modelValue: 'board' | 'graph' | 'info' = 'board') {
  return mount(LessonMobileTabs, {
    props: {
      modelValue,
      lesson: sampleLesson('m'),
      activeLineId: 'm-a',
      activeMoveIndex: 1,
      isPrinciplesExpanded: true,
      principleCount: 12,
      tabs,
    },
    attachTo: document.body,
  })
}

describe('LessonMobileTabs', () => {
  it('emits tab changes when triggers are clicked', async () => {
    const wrapper = mountTabs('board')
    const triggers = wrapper.findAll('[role="tab"]')
    expect(triggers).toHaveLength(3)
    await triggers[1].trigger('mousedown', { button: 0 })
    await triggers[1].trigger('click')
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['graph'])
    wrapper.unmount()
  })

  it('renders the graph tab and forwards move selections', async () => {
    const wrapper = mountTabs('graph')
    await nextTick()
    expect(wrapper.find('.move-graph').exists()).toBe(true)
    const nodes = wrapper.findAll('.tree-graph-node')
    expect(nodes.length).toBeGreaterThan(0)
    await nodes[1].trigger('click')
    const emitted = wrapper.emitted('selectMove')
    expect(emitted?.at(-1)).toEqual(['m-a', 1])
    wrapper.unmount()
  })

  it('renders the info tab and forwards principle toggles', async () => {
    const wrapper = mountTabs('info')
    await nextTick()
    expect(wrapper.find('.lesson-inspector-panel, .principles').exists()).toBe(true)
    expect(wrapper.text()).toContain('Điểm cần nhớ')
    await wrapper.find('.principles-toggle').trigger('click')
    expect(wrapper.emitted('togglePrinciples')).toHaveLength(1)
    wrapper.unmount()
  })
})
