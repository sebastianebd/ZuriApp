import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useCurrentShifts } from '../useCurrentShifts'
import { useAuthStore } from '@/stores/auth.store'
import { useServiceStore } from '@/stores/service.store'
import { useReplacementStore } from '@/stores/replacement.store'
import { useTurnAssignmentStore } from '@/stores/turn-assignment.store'
import { useShiftExceptionStore } from '@/stores/shift-exception.store'
import { useTurnTypeStore } from '@/stores/turn-type.store'
import { useTurnSiglaStore } from '@/stores/turn-sigla.store'
import { useAlertStore } from '@/stores/alert.store'

vi.mock('@/plugins/socket', () => ({
  socket: { on: vi.fn(), off: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }
}))

function flushPromises() {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function mountComposable(props: { readonly?: boolean; historyMode?: boolean; externalFilters?: any } = {}) {
  let result!: ReturnType<typeof useCurrentShifts>
  const wrapper = mount(
    defineComponent({
      setup() {
        result = useCurrentShifts(props)
        return () => null
      }
    })
  )
  return { wrapper, result }
}

describe('useCurrentShifts', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    localStorage.clear()

    const authStore = useAuthStore()
    vi.spyOn(authStore, 'hasPermission').mockImplementation(
      (perm: string) => perm === 'shifts.update' || perm === 'shifts.create'
    )

    const serviceStore = useServiceStore()
    vi.spyOn(serviceStore, 'fetchServices').mockImplementation(async () => {
      serviceStore.services = [{ _id: 'svc-1', nombre: 'Urgencia' } as any]
    })
    vi.spyOn(serviceStore, 'getServiceName').mockImplementation((id) =>
      id === 'svc-1' ? 'Urgencia' : ''
    )

    const turnTypeStore = useTurnTypeStore()
    vi.spyOn(turnTypeStore, 'fetchTurnTypes').mockResolvedValue([] as any)

    const turnSiglaStore = useTurnSiglaStore()
    vi.spyOn(turnSiglaStore, 'fetchSiglas').mockImplementation(async () => {
      turnSiglaStore.siglas = [
        { _id: 's1', sigla: 'L', nombre: 'Largo', activo: true } as any,
        { _id: 's2', sigla: 'I', nombre: 'Inactiva', activo: false } as any
      ]
    })

    const replacementStore = useReplacementStore()
    vi.spyOn(replacementStore, 'fetchGridReplacements').mockResolvedValue([] as any)

    const turnAssignmentStore = useTurnAssignmentStore()
    vi.spyOn(turnAssignmentStore, 'loadAssignments').mockResolvedValue(undefined as any)

    const exceptionStore = useShiftExceptionStore()
    vi.spyOn(exceptionStore, 'loadExceptions').mockResolvedValue(undefined as any)

    const alertStore = useAlertStore()
    vi.spyOn(alertStore, 'fetchAlerts').mockResolvedValue(undefined as any)
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('carga solo servicios y diccionarios cuando no hay servicio seleccionado y filtra siglas activas', async () => {
    const replacementStore = useReplacementStore()
    const turnAssignmentStore = useTurnAssignmentStore()
    const exceptionStore = useShiftExceptionStore()
    const turnTypeStore = useTurnTypeStore()
    const turnSiglaStore = useTurnSiglaStore()
    const alertStore = useAlertStore()

    const { result } = mountComposable()
    await flushPromises()

    expect(alertStore.fetchAlerts).toHaveBeenCalledWith(undefined)
    expect(turnTypeStore.fetchTurnTypes).toHaveBeenCalledWith(true)
    expect(turnSiglaStore.fetchSiglas).toHaveBeenCalled()
    expect(replacementStore.fetchGridReplacements).not.toHaveBeenCalled()
    expect(turnAssignmentStore.loadAssignments).not.toHaveBeenCalled()
    expect(exceptionStore.loadExceptions).not.toHaveBeenCalled()
    expect(result.loading.value).toBe(false)
    expect(result.hasUpdatePermission.value).toBe(true)
    expect(result.hasCreatePermission.value).toBe(true)
    expect(result.turnSiglas.value).toHaveLength(1)
    expect(result.turnSiglas.value[0].sigla).toBe('L')
  })

  it('carga reemplazos, asignaciones y excepciones cuando se selecciona un servicio válido', async () => {
    const replacementStore = useReplacementStore()
    const turnAssignmentStore = useTurnAssignmentStore()
    const exceptionStore = useShiftExceptionStore()
    const alertStore = useAlertStore()

    const { result } = mountComposable()
    await flushPromises()
    vi.clearAllMocks()

    result.selectedService.value = 'svc-1'
    await nextTick()
    await flushPromises()

    expect(alertStore.fetchAlerts).toHaveBeenCalledWith('svc-1')
    expect(replacementStore.fetchGridReplacements).toHaveBeenCalledWith(
      expect.objectContaining({ servicio: 'svc-1' })
    )
    expect(turnAssignmentStore.loadAssignments).toHaveBeenCalled()
    expect(exceptionStore.loadExceptions).toHaveBeenCalled()
    expect(result.selectedServiceName.value).toBe('Urgencia')
    expect(result.loading.value).toBe(false)
  })

  it('limpia el servicio restaurado si ya no existe en los servicios cargados', async () => {
    localStorage.setItem('zuriapp_shifts_selected_service', 'svc-obsoleto')

    const { result } = mountComposable()
    await flushPromises()

    expect(result.selectedService.value).toBeNull()
    expect(localStorage.getItem('zuriapp_shifts_selected_service')).toBeNull()
  })

  it('recarga los datos cuando cambia el mes (currentDate)', async () => {
    const { result } = mountComposable()
    await flushPromises()
    vi.clearAllMocks()

    result.nextMonth()
    await nextTick()
    await flushPromises()

    const serviceStore = useServiceStore()
    expect(serviceStore.fetchServices).toHaveBeenCalled()
    expect(result.loading.value).toBe(false)
  })

  it('usa externalFilters.service en historyMode', async () => {
    const replacementStore = useReplacementStore()
    const { result } = mountComposable({
      historyMode: true,
      externalFilters: { service: 'svc-1' }
    })
    await flushPromises()

    expect(replacementStore.fetchGridReplacements).toHaveBeenCalledWith(
      expect.objectContaining({ servicio: 'svc-1' })
    )
    expect(result.selectedServiceName.value).toBe('Urgencia')
  })

  it('apaga loading incluso cuando falla la carga de datos', async () => {
    const serviceStore = useServiceStore()
    const { result } = mountComposable()
    await flushPromises()

    vi.spyOn(serviceStore, 'fetchServices').mockRejectedValueOnce(new Error('Network error'))
    await expect(result.loadData()).rejects.toThrow('Network error')
    expect(result.loading.value).toBe(false)
  })
})
