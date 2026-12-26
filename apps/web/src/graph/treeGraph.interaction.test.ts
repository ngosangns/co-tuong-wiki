import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { renderTreeGraph, type TreeGraphData, type TreeGraphNode } from './treeGraph'

function node(id: string, label = id): TreeGraphNode {
  return { id, label }
}

function baseGraph(): TreeGraphData {
  return {
    nodes: [node('a', 'Alpha'), node('b', 'Beta'), node('c', 'Gamma')],
    links: [
      { source: 'a', target: 'b' },
      { source: 'a', target: 'c', type: 'active' },
    ],
  }
}

describe('renderTreeGraph interactions', () => {
  let container: HTMLElement
  let onSelect: Mock<(node: TreeGraphNode) => void>
  let onClear: Mock<() => void>
  let onZoom: Mock<(isZoomed: boolean) => void>

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    onSelect = vi.fn<(node: TreeGraphNode) => void>()
    onClear = vi.fn<() => void>()
    onZoom = vi.fn<(isZoomed: boolean) => void>()
  })

  afterEach(() => {
    container.remove()
  })

  it('selects nodes by click, highlights related nodes and clears on canvas click', () => {
    const renderer = renderTreeGraph({
      container,
      graph: baseGraph(),
      selectedId: '',
      nodeColor: (item) => `color-${item.state ?? 'none'}`,
      edgeColor: (type) => `edge-${type}`,
      onSelectNode: onSelect,
      onClearSelection: onClear,
    })
    const groups = Array.from(container.querySelectorAll('.tree-graph-node'))
    expect(groups).toHaveLength(3)
    ;(groups[1] as SVGGElement).dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect.mock.calls[0][0].id).toBe('b')
    expect(groups[1].classList.contains('is-selected')).toBe(true)
    expect(groups[0].classList.contains('is-dimmed')).toBe(false)
    expect(groups[2].classList.contains('is-dimmed')).toBe(true)
    const links = Array.from(container.querySelectorAll('.tree-graph-link'))
    expect(links[0].classList.contains('is-dimmed')).toBe(false)
    expect(links[1].classList.contains('is-dimmed')).toBe(true)
    expect(links[1].getAttribute('stroke')).toBe('edge-active')
    expect(links[1].getAttribute('stroke-width')).toBe('2.4')

    container.querySelector('svg')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onClear).toHaveBeenCalledTimes(1)
    expect(groups[1].classList.contains('is-selected')).toBe(false)
    renderer.kill()
  })

  it('supports Enter/Space selection and arrow-key focus movement with wrap-around', () => {
    const renderer = renderTreeGraph({
      container,
      graph: baseGraph(),
      selectedId: '',
      nodeColor: () => '#000',
      edgeColor: () => '#000',
      onSelectNode: onSelect,
    })
    const groups = Array.from(container.querySelectorAll('.tree-graph-node')) as SVGGElement[]
    groups[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(onSelect.mock.calls[0][0].id).toBe('b')
    groups[1].dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }))
    expect(onSelect).toHaveBeenCalledTimes(2)
    groups[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }))
    expect(onSelect).toHaveBeenCalledTimes(2)

    groups[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    expect(document.activeElement).toBe(groups[1])
    groups[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(document.activeElement).toBe(groups[0])
    renderer.kill()
  })

  it('updates states and selection programmatically and ignores unknown ids', () => {
    const renderer = renderTreeGraph({
      container,
      graph: baseGraph(),
      selectedId: 'b',
      nodeColor: (item) => `color-${item.state ?? 'none'}`,
      edgeColor: (type) => `edge-${type}`,
      onSelectNode: onSelect,
    })
    const groups = Array.from(container.querySelectorAll('.tree-graph-node'))
    expect(groups[1].classList.contains('is-selected')).toBe(true)

    renderer.setSelected('c')
    expect(groups[2].classList.contains('is-selected')).toBe(true)
    expect(groups[1].classList.contains('is-selected')).toBe(false)
    renderer.setSelected('missing')
    expect(container.querySelectorAll('.tree-graph-node.is-selected')).toHaveLength(0)

    renderer.setStates({ a: 'past', b: 'active', c: 'future', unknown: 'active' })
    const circles = Array.from(container.querySelectorAll('.tree-graph-node circle'))
    expect(circles[1].getAttribute('fill')).toBe('color-active')
    expect(circles[0].getAttribute('fill')).toBe('color-past')
    const links = Array.from(container.querySelectorAll('.tree-graph-link'))
    // Link a->b targets active b, link a->c targets future c.
    expect(links[0].getAttribute('stroke')).toBe('edge-active')
    expect(links[0].getAttribute('stroke-width')).toBe('2.4')
    expect(links[1].getAttribute('stroke')).toBe('edge-next')
    expect(links[1].getAttribute('stroke-width')).toBe('1.4')
    renderer.kill()
  })

  it('fits, resets and handles wheel zoom state', () => {
    const renderer = renderTreeGraph({
      container,
      graph: baseGraph(),
      selectedId: '',
      nodeColor: () => '#000',
      edgeColor: () => '#000',
      onSelectNode: onSelect,
      onZoomChange: onZoom,
    })
    const svg = container.querySelector('svg')!
    expect(svg.getAttribute('viewBox')).toBeTruthy()
    expect(svg.style.width).toMatch(/px$/)
    renderer.fit()
    expect(renderer.isZoomed()).toBe(false)
    renderer.reset()
    expect(renderer.isZoomed()).toBe(false)
    expect(onZoom).toHaveBeenCalledWith(false)
    renderer.kill()
  })

  it('normalizes incomplete graphs, truncates long labels and no-ops after kill', () => {
    const longLabel = 'A very long node label that should be truncated in the svg text'
    const graph: TreeGraphData = {
      nodes: [
        node('', 'empty'),
        node('  ', 'blank'),
        node('root', longLabel),
        node('root', 'duplicate'),
        node('child', 'Child'),
        node('cycle-a', 'Cycle A'),
        node('cycle-b', 'Cycle B'),
      ],
      links: [
        { source: 'missing', target: 'child' },
        { source: 'root', target: 'child' },
        { source: 'root', target: 'root' },
        { source: 'root', target: 'missing' },
        { source: 'cycle-a', target: 'cycle-b' },
        { source: 'cycle-b', target: 'cycle-a' },
      ],
    }
    const renderer = renderTreeGraph({
      container,
      graph,
      selectedId: 'unknown',
      nodeColor: () => '#000',
      edgeColor: () => '#000',
      onSelectNode: onSelect,
    })
    const groups = Array.from(container.querySelectorAll('.tree-graph-node'))
    expect(groups).toHaveLength(2)
    expect(groups[0].textContent).toContain('...')
    expect(groups[0].querySelector('title')?.textContent).toBe(longLabel)
    expect(groups[0].getAttribute('aria-label')).toBe(longLabel)
    expect(container.querySelectorAll('.tree-graph-link')).toHaveLength(1)

    renderer.kill()
    expect(container.querySelector('svg')).toBeNull()
    renderer.fit()
    renderer.reset()
    renderer.setSelected('root')
    renderer.setStates({ root: 'active' })
    expect(renderer.isZoomed()).toBe(false)
  })

  it('renders an empty graph with default bounds', () => {
    const renderer = renderTreeGraph({
      container,
      graph: { nodes: [], links: [] },
      selectedId: '',
      nodeColor: () => '#000',
      edgeColor: () => '#000',
      onSelectNode: onSelect,
    })
    expect(container.querySelectorAll('.tree-graph-node')).toHaveLength(0)
    expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('-40 -40 80 80')
    renderer.kill()
  })
})
