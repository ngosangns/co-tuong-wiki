import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import MoveGraph from './MoveGraph.vue'
import { sampleLines } from '../test/fixtures'

describe('MoveGraph', () => {
  it('renders the trie, stats and active move in the toolbar', async () => {
    const lines = sampleLines('x')
    const wrapper = mount(MoveGraph, {
      props: { lines, activeLineId: 'x-a', activeMoveIndex: 1, title: 'Cây biến' },
      attachTo: document.body,
    })
    await nextTick()
    expect(wrapper.text()).toContain('Cây biến')
    expect(wrapper.find('h3').text()).toBe('Cây biến')
    expect(wrapper.find('.tree-graph-svg').exists()).toBe(true)
    expect(wrapper.findAll('.tree-graph-node')).toHaveLength(5)
    expect(wrapper.findAll('.tree-graph-link')).toHaveLength(4)
    expect(wrapper.find('.graph-position-side').text()).toBe('Đỏ')
    expect(wrapper.find('.graph-position strong').text()).toBe('1. Pháo 2 bình 5')

    const labels = wrapper.findAll('.tree-graph-node').map((node) => node.attributes('aria-label'))
    expect(labels).toContain('Vị trí chuẩn · 2 biến')
    expect(labels).toContain('1. Pháo 2 bình 5 · 2 biến')
    expect(labels).toContain('1... Mã 8 tiến 7')
    wrapper.unmount()
  })

  it('emits selectMove for start, active and non-active branch nodes', async () => {
    const lines = sampleLines('x')
    const wrapper = mount(MoveGraph, {
      props: { lines, activeLineId: 'x-a', activeMoveIndex: 1, initialFen: undefined },
      attachTo: document.body,
    })
    await nextTick()
    const findNode = (label: string) =>
      wrapper.findAll('.tree-graph-node').find((node) => node.attributes('aria-label') === label)!

    await findNode('Vị trí chuẩn · 2 biến').trigger('click')
    expect(wrapper.emitted('selectMove')?.[0]).toEqual(['x-a', 0])

    await findNode('1. Pháo 2 bình 5 · 2 biến').trigger('click')
    expect(wrapper.emitted('selectMove')?.[1]).toEqual(['x-a', 1])

    // Branch only belonging to line b selects line b.
    await findNode('1... Mã 2 tiến 3').trigger('click')
    expect(wrapper.emitted('selectMove')?.[2]).toEqual(['x-b', 2])

    // Clicking the canvas background clears the local selection back to the active move.
    await wrapper.find('.tree-graph-svg').trigger('click')
    expect(wrapper.find('.graph-position strong').text()).toBe('1. Pháo 2 bình 5')
    wrapper.unmount()
  })

  it('supports keyboard selection and arrow navigation between nodes', async () => {
    const lines = sampleLines('x')
    const wrapper = mount(MoveGraph, {
      props: { lines, activeLineId: 'x-a', activeMoveIndex: 0 },
      attachTo: document.body,
    })
    await nextTick()
    const nodes = wrapper.findAll('.tree-graph-node')
    await nodes[1].trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('selectMove')?.at(-1)).toEqual(['x-a', 1])
    await nodes[1].trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('selectMove')?.length).toBe(2)
    await nodes[0].trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(nodes[1].element)
    await nodes[0].trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(nodes[1].element)
    await nodes[0].trigger('keydown', { key: 'a' })
    wrapper.unmount()
  })

  it('uses the toolbar slot with fit/stats and collapses the default toolbar', async () => {
    const lines = sampleLines('x')
    const slotted = mount(MoveGraph, {
      props: { lines, activeLineId: 'x-a', activeMoveIndex: 2 },
      slots: {
        toolbar: `<template #toolbar="{ fit, stats }">
          <button class="custom-fit" @click="fit">Fit {{ stats }}</button>
        </template>`,
      },
      attachTo: document.body,
    })
    await nextTick()
    expect(slotted.find('.custom-fit').text()).toContain('2 biến, 5 nước')
    await slotted.find('.custom-fit').trigger('click')
    slotted.unmount()

    const wrapper = mount(MoveGraph, {
      props: {
        lines,
        activeLineId: 'x-a',
        activeMoveIndex: 2,
        isCollapsible: true,
        isCollapsed: false,
      },
      attachTo: document.body,
    })
    await nextTick()
    await wrapper.find('.graph-title-button').trigger('click')
    expect(wrapper.emitted('toggleCollapse')).toHaveLength(1)
    await wrapper.setProps({ isCollapsed: true })
    expect(wrapper.find('.tree-graph-svg').exists()).toBe(false)
    expect(wrapper.find('.graph-collapse-label').text()).toBe('Mở')
    await wrapper.setProps({ isCollapsed: false })
    await nextTick()
    expect(wrapper.find('.tree-graph-svg').exists()).toBe(true)
    expect(wrapper.find('.graph-collapse-label').text()).toBe('Đóng')
    wrapper.unmount()
  })

  it('uses the default toolbar with fit/reset buttons and updates selection when active props change', async () => {
    const lines = sampleLines('x')
    const wrapper = mount(MoveGraph, {
      props: { lines, activeLineId: 'x-a', activeMoveIndex: 0, title: undefined },
      attachTo: document.body,
    })
    await nextTick()
    expect(wrapper.find('h3').text()).toBe('Cây nước đi')
    expect(wrapper.find('.graph-position strong').text()).toBe('Bắt đầu')
    expect(wrapper.find('.graph-fit-button').exists()).toBe(true)
    expect(wrapper.find('.graph-reset-button').exists()).toBe(false)
    await wrapper.find('.graph-fit-button').trigger('click')

    await wrapper.setProps({ activeLineId: 'x-b', activeMoveIndex: 2 })
    await nextTick()
    expect(wrapper.find('.graph-position-side').text()).toBe('Đen')
    expect(wrapper.find('.graph-position strong').text()).toBe('1... Mã 2 tiến 3')

    // Selecting an active node then collapsing/expanding keeps the graph alive.
    await wrapper.find('.graph-fit-button').trigger('click')
    wrapper.unmount()
  })

  it('renders custom FEN roots and missing lines gracefully', async () => {
    const lines = sampleLines('x')
    lines[0] = { ...lines[0], id: 'custom', initialFen: '4k4/9/9/9/9/9/9/9/9/4K4 w - - 0 1' }
    const wrapper = mount(MoveGraph, {
      props: { lines: [lines[0]], activeLineId: 'custom', activeMoveIndex: 1 },
      attachTo: document.body,
    })
    await nextTick()
    const labels = wrapper.findAll('.tree-graph-node').map((node) => node.attributes('aria-label'))
    expect(labels).toContain('Vị trí FEN · 1 biến')
    // The custom board does not contain the cannon, so the move falls back to coordinates.
    expect(wrapper.findAll('.tree-graph-node')).toHaveLength(4)
    expect(wrapper.find('.graph-position strong').text()).toContain('(7,7)→(4,7)')
    wrapper.unmount()

    const empty = mount(MoveGraph, {
      props: { lines: [], activeLineId: '', activeMoveIndex: 0 },
      attachTo: document.body,
    })
    await nextTick()
    expect(empty.find('.tree-graph-svg').exists()).toBe(true)
    expect(empty.findAll('.tree-graph-node')).toHaveLength(0)
    expect(empty.text()).toContain('Chưa chọn nước')
    empty.unmount()
  })
})
