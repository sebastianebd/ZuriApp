import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import { useReports } from './useReports'
import { useStaffStore } from '@/stores/staff.store'
import { useTurnSiglaStore } from '@/stores/turn-sigla.store'
import { useServiceStore } from '@/stores/service.store'
import { usePeriodStore } from '@/stores/period.store'
import type { IStaff } from '@/types/staff.types'

function buildStaff(id: string, firstName: string, lastName: string, rut: string): IStaff {
  return {
    _id: id,
    rut,
    firstName,
    lastName,
    isActive: true,
    roleId: { _id: 'role-1', name: 'Funcionario', level: 10 },
    positionId: { _id: 'pos-1', name: 'TENS' }
  }
}

function mountUseReports() {
  let composableResult!: ReturnType<typeof useReports>
  const showAlert = vi.fn()

  const Host = defineComponent({
    setup() {
      composableResult = useReports()
      return () => null
    }
  })

  const wrapper = mount(Host, {
    global: {
      provide: {
        showAlert
      }
    }
  })

  return { result: composableResult, wrapper, showAlert }
}

describe('useReports composable', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()

    const periodStore = usePeriodStore()
    vi.spyOn(periodStore, 'fetchPeriod').mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('en onMounted solicita searchStaff con limit <= 100 y carga siglas y servicios', async () => {
    const staffStore = useStaffStore()
    const siglaStore = useTurnSiglaStore()
    const serviceStore = useServiceStore()

    const mockStaff = [buildStaff('s1', 'Ana', 'Gomez', '11.111.111-1')]
    const searchSpy = vi.spyOn(staffStore, 'searchStaff').mockResolvedValue(mockStaff)
    const siglasSpy = vi.spyOn(siglaStore, 'fetchSiglas').mockResolvedValue(undefined)
    const servicesSpy = vi.spyOn(serviceStore, 'fetchServices').mockResolvedValue(undefined)

    const { result, wrapper } = mountUseReports()
    await flushPromises()

    expect(searchSpy).toHaveBeenCalledTimes(1)
    const callArgs = searchSpy.mock.calls[0][0]
    expect(callArgs.search).toBe('')
    expect(callArgs.limit).toBeDefined()
    expect(callArgs.limit).toBeLessThanOrEqual(100)
    expect(callArgs.limit).toBe(50)

    expect(result.userOptions.value).toEqual(mockStaff)
    expect(siglasSpy).toHaveBeenCalledTimes(1)
    expect(servicesSpy).toHaveBeenCalledTimes(1)

    wrapper.unmount()
  })

  it('en onSearch solicita searchStaff con limit <= 100 tras el debounce', async () => {
    vi.useFakeTimers()

    const staffStore = useStaffStore()
    const siglaStore = useTurnSiglaStore()
    const serviceStore = useServiceStore()

    const initialStaff = [buildStaff('s1', 'Ana', 'Gomez', '11.111.111-1')]
    const searchedStaff = [buildStaff('s2', 'Maria', 'Silva', '22.222.222-2')]

    const searchSpy = vi
      .spyOn(staffStore, 'searchStaff')
      .mockResolvedValueOnce(initialStaff)
      .mockResolvedValueOnce(searchedStaff)
    vi.spyOn(siglaStore, 'fetchSiglas').mockResolvedValue(undefined)
    vi.spyOn(serviceStore, 'fetchServices').mockResolvedValue(undefined)

    const { result, wrapper } = mountUseReports()
    await flushPromises()

    const loadingFn = vi.fn()
    result.onSearch('Maria', loadingFn)

    expect(loadingFn).toHaveBeenCalledWith(true)
    await vi.advanceTimersByTimeAsync(350)
    await flushPromises()

    expect(searchSpy).toHaveBeenCalledTimes(2)
    const searchCall = searchSpy.mock.calls[1][0]
    expect(searchCall.search).toBe('Maria')
    expect(searchCall.limit).toBeDefined()
    expect(searchCall.limit).toBeLessThanOrEqual(100)
    expect(searchCall.limit).toBe(50)

    expect(result.userOptions.value).toEqual(searchedStaff)
    expect(loadingFn).toHaveBeenLastCalledWith(false)

    wrapper.unmount()
  })

  it('si searchStaff rechaza en onMounted, fetchSiglas y fetchServices se ejecutan igualmente', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const staffStore = useStaffStore()
    const siglaStore = useTurnSiglaStore()
    const serviceStore = useServiceStore()

    vi.spyOn(staffStore, 'searchStaff').mockRejectedValueOnce(new Error('400 Bad Request'))
    const siglasSpy = vi.spyOn(siglaStore, 'fetchSiglas').mockResolvedValue(undefined)
    const servicesSpy = vi.spyOn(serviceStore, 'fetchServices').mockResolvedValue(undefined)

    const { result, wrapper } = mountUseReports()
    await flushPromises()

    expect(result.userOptions.value).toEqual([])
    expect(siglasSpy).toHaveBeenCalledTimes(1)
    expect(servicesSpy).toHaveBeenCalledTimes(1)

    consoleErrorSpy.mockRestore()
    wrapper.unmount()
  })
})
