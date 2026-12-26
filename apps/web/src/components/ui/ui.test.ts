import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import Badge from './badge.vue'
import Button from './button.vue'
import Card from './card.vue'
import CardContent from './card-content.vue'
import CardDescription from './card-description.vue'
import CardFooter from './card-footer.vue'
import CardHeader from './card-header.vue'
import CardTitle from './card-title.vue'
import Input from './input.vue'
import Separator from './separator.vue'
import Sheet from './sheet.vue'
import Skeleton from './skeleton.vue'
import Tabs from './tabs.vue'
import TabsContent from './tabs-content.vue'
import TabsList from './tabs-list.vue'
import TabsTrigger from './tabs-trigger.vue'
import { cn } from '../../lib/utils'

describe('ui primitives', () => {
  it('cn merges tailwind classes', () => {
    expect(cn('p-2', 'p-4')).toBe('p-4')
    expect(cn('text-sm', false && 'hidden', 'font-bold')).toBe('text-sm font-bold')
  })

  it('Badge renders variants and slots', () => {
    const wrapper = mount(Badge, {
      props: { variant: 'outline', class: 'custom' },
      slots: { default: 'Badge text' },
    })
    expect(wrapper.text()).toBe('Badge text')
    expect(wrapper.classes()).toContain('custom')
    expect(wrapper.classes()).toContain('text-foreground')
    const secondary = mount(Badge, { props: { variant: 'secondary' } })
    expect(secondary.classes()).toContain('bg-secondary')
    wrapper.unmount()
    secondary.unmount()
  })

  it('Button renders variants, sizes and forwards attributes', async () => {
    let clicks = 0
    const wrapper = mount(Button, {
      props: { variant: 'destructive', size: 'sm', class: 'extra' },
      attrs: { type: 'button', disabled: true, onClick: () => (clicks += 1) },
      slots: { default: 'Delete' },
    })
    expect(wrapper.text()).toBe('Delete')
    expect(wrapper.classes()).toContain('extra')
    expect(wrapper.classes()).toContain('bg-destructive')
    expect(wrapper.attributes('disabled')).toBeDefined()
    await wrapper.trigger('click')
    expect(clicks).toBe(0)
    const ghost = mount(Button, { props: { variant: 'ghost', size: 'icon' } })
    expect(ghost.classes()).toContain('hover:bg-accent')
    wrapper.unmount()
    ghost.unmount()
  })

  it('Card renders variant, interactive flag and custom element', () => {
    const flat = mount(Card, { slots: { default: 'Card body' } })
    expect(flat.element.tagName).toBe('SECTION')
    expect(flat.classes()).toContain('card-flat')
    expect(flat.text()).toBe('Card body')
    const outlined = mount(Card, { props: { variant: 'outlined', interactive: true, as: 'article' } })
    expect(outlined.element.tagName).toBe('ARTICLE')
    expect(outlined.classes()).toContain('card-outlined')
    expect(outlined.classes()).toContain('card-interactive')
    flat.unmount()
    outlined.unmount()
  })

  it('Card subcomponents render their slots and classes', () => {
    const wrapper = mount({
      components: { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle },
      template: `<Card><CardHeader class="h"><CardTitle>T</CardTitle><CardDescription>D</CardDescription></CardHeader><CardContent>C</CardContent><CardFooter>F</CardFooter></Card>`,
    })
    expect(wrapper.find('.card-header').exists() || wrapper.find('div.h').exists()).toBe(true)
    expect(wrapper.find('h3').text()).toBe('T')
    expect(wrapper.text()).toContain('D')
    expect(wrapper.text()).toContain('C')
    expect(wrapper.text()).toContain('F')
    wrapper.unmount()
  })

  it('Input renders attributes and emits input updates', async () => {
    const wrapper = mount(Input, {
      props: { modelValue: 'abc', placeholder: 'Search', type: 'search', class: 'extra' },
    })
    expect(wrapper.attributes('type')).toBe('search')
    expect(wrapper.attributes('placeholder')).toBe('Search')
    expect((wrapper.element as HTMLInputElement).value).toBe('abc')
    expect(wrapper.classes()).toContain('extra')
    await wrapper.setValue('next')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['next'])
    const defaultType = mount(Input, { props: {} })
    expect(defaultType.attributes('type')).toBe('text')
    wrapper.unmount()
    defaultType.unmount()
  })

  it('Separator and Skeleton render accessibility attributes and classes', () => {
    const horizontal = mount(Separator)
    expect(horizontal.attributes('role')).toBe('separator')
    expect(horizontal.attributes('aria-orientation')).toBe('horizontal')
    const vertical = mount(Separator, { props: { orientation: 'vertical', class: 'v' } })
    expect(vertical.attributes('aria-orientation')).toBe('vertical')
    expect(vertical.classes()).toContain('v')
    const skeleton = mount(Skeleton, { slots: { default: 'Loading' } })
    expect(skeleton.classes()).toContain('animate-pulse')
    expect(skeleton.text()).toBe('Loading')
    horizontal.unmount()
    vertical.unmount()
    skeleton.unmount()
  })

  it('Tabs wrappers render triggers/content and emit changes', async () => {
    const wrapper = mount({
      components: { Tabs, TabsList, TabsTrigger, TabsContent },
      data: () => ({ tab: 'a' }),
      template: `<Tabs v-model="tab"><TabsList><TabsTrigger value="a">A</TabsTrigger><TabsTrigger value="b">B</TabsTrigger></TabsList><TabsContent value="a">Content A</TabsContent><TabsContent value="b">Content B</TabsContent></Tabs>`,
    })
    const triggers = wrapper.findAll('[role="tab"]')
    expect(triggers).toHaveLength(2)
    expect(wrapper.text()).toContain('Content A')
    expect(wrapper.text()).not.toContain('Content B')
    await triggers[1].trigger('mousedown', { button: 0 })
    await triggers[1].trigger('click')
    await nextTick()
    expect(wrapper.text()).toContain('Content B')
    wrapper.unmount()
  })

  it('Tabs emits update:modelValue from the root', async () => {
    const onUpdate = vi.fn()
    const wrapper = mount({
      components: { Tabs, TabsList, TabsTrigger },
      template: `<Tabs :model-value="'a'" @update:model-value="onUpdate"><TabsList><TabsTrigger value="a">A</TabsTrigger><TabsTrigger value="b">B</TabsTrigger></TabsList></Tabs>`,
      setup: () => ({ onUpdate }),
    })
    const trigger = wrapper.findAll('[role="tab"]')[1]
    await trigger.trigger('mousedown', { button: 0 })
    await trigger.trigger('click')
    expect(onUpdate).toHaveBeenCalledWith('b')
    wrapper.unmount()
  })

  it('Sheet opens its content from the trigger slot', async () => {
    const wrapper = mount(Sheet, {
      props: { side: 'left' },
      slots: {
        trigger: () => h('button', { class: 'open-sheet' }, 'Open'),
        default: () => h('p', { class: 'sheet-body' }, 'Sheet content'),
      },
      attachTo: document.body,
    })
    const trigger = wrapper.find('.open-sheet')
    expect(trigger.exists()).toBe(true)
    await trigger.trigger('click')
    await nextTick()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(document.body.textContent).toContain('Sheet content')
    expect(document.body.querySelector('.sr-only')?.textContent).toBe('Close')
    wrapper.unmount()
  })
})
