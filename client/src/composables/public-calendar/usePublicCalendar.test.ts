import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { EventContentArg } from '@fullcalendar/core'
import { usePublicCalendar } from './usePublicCalendar'

vi.mock('vue-router', () => ({
  useRoute: () => ({
    query: {},
  }),
}))

describe('usePublicCalendar - Render seguro sin XSS en FullCalendar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  function mountComposable() {
    let exposed: ReturnType<typeof usePublicCalendar> | null = null
    const Host = defineComponent({
      setup() {
        exposed = usePublicCalendar()
        return () => h('div')
      },
    })
    mount(Host)
    if (!exposed) throw new Error('Composable not initialized')
    return exposed as ReturnType<typeof usePublicCalendar>
  }

  it('eventContent retorna { domNodes: [div] } sin propiedad html y escapa payloads <img onerror>', () => {
    const { calendarOptions } = mountComposable()
    const payload = '<img src=x onerror=alert(1)>'

    const result = calendarOptions.eventContent({
      event: {
        title: payload,
        backgroundColor: '#2563eb',
      },
    } as unknown as EventContentArg) as unknown as {
      html?: string
      domNodes?: HTMLElement[]
    }

    expect(result.html).toBeUndefined()
    expect(Array.isArray(result.domNodes)).toBe(true)
    expect(result.domNodes).toHaveLength(1)

    const el = result.domNodes![0]
    expect(el.tagName).toBe('DIV')
    expect(el.className).toContain('fc-event-custom-content')
    expect(el.textContent).toBe(payload)
    expect(el.querySelector('img')).toBeNull()
  })

  it('eventContent neutraliza payloads <script> y colores CSS maliciosos', () => {
    const { calendarOptions } = mountComposable()
    const payload = '<script>alert(1)</script>'

    const result = calendarOptions.eventContent({
      event: {
        title: payload,
        backgroundColor: 'red; background-image: url(javascript:alert(1))',
      },
    } as unknown as EventContentArg) as unknown as {
      html?: string
      domNodes?: HTMLElement[]
    }

    expect(result.html).toBeUndefined()
    expect(result.domNodes).toHaveLength(1)

    const el = result.domNodes![0]
    expect(el.textContent).toBe(payload)
    expect(el.querySelector('script')).toBeNull()
    expect(el.style.backgroundImage).toBe('')
  })
})
