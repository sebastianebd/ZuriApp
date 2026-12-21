import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { useShiftsExceptions } from '../useShiftsExceptions'
import { useAuthStore } from '@/stores/auth.store'
import { useShiftExceptionStore } from '@/stores/shift-exception.store'
import { useTurnSiglaStore } from '@/stores/turn-sigla.store'
import { useAlertStore } from '@/stores/alert.store'
import type { GridRow } from '../useShiftsGrid'

vi.mock('@/plugins/socket', () => ({
  socket: { on: vi.fn(), off: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }
}))

function createMockRow(shift: any = { sigla: 'L', baseSigla: 'L', assignmentId: 'a-1', assignmentName: 'cuarto turno', availableSiglas: ['L', 'N', 'X'] }): GridRow {
  return {
    _id: 'a-1',
    userId: 'u-1',
    nombre: 'ANA',
    apellido: 'PEREZ',
    cargo: 'TENS',
    servicio: 'svc-1',
    tipo_turno: 'Cuarto Turno',
    fecha_inicio: '2026-04-01',
    getShift: vi.fn(() => shift)
  }
}

describe('useShiftsExceptions', () => {
  let state: any
  let grid: any
  let authStore: ReturnType<typeof useAuthStore>
  let exceptionStore: ReturnType<typeof useShiftExceptionStore>
  let turnSiglaStore: ReturnType<typeof useTurnSiglaStore>
  let alertStore: ReturnType<typeof useAlertStore>

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()

    authStore = useAuthStore()
    authStore.IStaff = { _id: 'staff-admin-1' } as any
    vi.spyOn(authStore, 'hasPermission').mockReturnValue(true)

    exceptionStore = useShiftExceptionStore()
    vi.spyOn(exceptionStore, 'findException').mockReturnValue(undefined)
    vi.spyOn(exceptionStore, 'createException').mockResolvedValue({ _id: 'exc-new' } as any)
    vi.spyOn(exceptionStore, 'deleteException').mockResolvedValue(undefined as any)

    turnSiglaStore = useTurnSiglaStore()
    vi.spyOn(turnSiglaStore, 'mapSiglaToNombre').mockReturnValue('Largo')

    alertStore = useAlertStore()
    vi.spyOn(alertStore, 'fetchAlerts').mockResolvedValue(undefined as any)

    state = {
      selectedService: ref('svc-1'),
      alertComponent: ref({ show: vi.fn() })
    }
    grid = {
      isEditableDate: vi.fn(() => true)
    }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('handleCellClick ignora clics en modo readonly, sin permiso, fecha no editable o sin turno', () => {
    const row = createMockRow()
    const date = new Date(2026, 3, 10)

    const exReadonly = useShiftsExceptions(state, grid, { readonly: true })
    exReadonly.handleCellClick(row, date)
    expect(exReadonly.showModifyModal.value).toBe(false)

    vi.spyOn(authStore, 'hasPermission').mockReturnValueOnce(false)
    const exNoPerm = useShiftsExceptions(state, grid, {})
    exNoPerm.handleCellClick(row, date)
    expect(exNoPerm.showModifyModal.value).toBe(false)

    grid.isEditableDate.mockReturnValueOnce(false)
    exNoPerm.handleCellClick(row, date)
    expect(exNoPerm.showModifyModal.value).toBe(false)

    exNoPerm.handleCellClick(createMockRow(null), date)
    expect(exNoPerm.showModifyModal.value).toBe(false)
  })

  it('handleCellClick abre el modal con datos de la celda y detecta si hay excepción', () => {
    vi.spyOn(exceptionStore, 'findException').mockReturnValueOnce({ _id: 'exc-1' } as any)
    const ex = useShiftsExceptions(state, grid, {})
    const date = new Date(2026, 3, 10)

    ex.handleCellClick(createMockRow(), date)

    expect(ex.showModifyModal.value).toBe(true)
    expect(ex.selectedShiftData.value).toMatchObject({
      assignmentId: 'a-1',
      assignmentName: 'Cuarto Turno',
      availableSiglas: ['L', 'N', 'X'],
      hasException: true
    })
  })

  it('handleSaveException valida sesión activa antes de crear una excepción', async () => {
    authStore.IStaff = null as any
    const ex = useShiftsExceptions(state, grid, {})
    ex.handleCellClick(createMockRow(), new Date(2026, 3, 10))

    await ex.handleSaveException({ override_type: 'Noche' })

    expect(exceptionStore.createException).not.toHaveBeenCalled()
    expect(state.alertComponent.value.show).toHaveBeenCalledWith(
      'Error',
      'Debe iniciar sesión para realizar cambios',
      'error'
    )
  })

  it('handleSaveException cierra el modal si se elige baseSigla sin excepción previa', async () => {
    const ex = useShiftsExceptions(state, grid, {})
    ex.handleCellClick(createMockRow(), new Date(2026, 3, 10))

    await ex.handleSaveException({ override_type: 'L' })

    expect(exceptionStore.createException).not.toHaveBeenCalled()
    expect(exceptionStore.deleteException).not.toHaveBeenCalled()
    expect(ex.showModifyModal.value).toBe(false)
  })

  it('handleSaveException restaura patrón si se elige baseSigla y existe excepción previa', async () => {
    vi.spyOn(exceptionStore, 'findException').mockReturnValue({ _id: 'exc-1' } as any)
    const ex = useShiftsExceptions(state, grid, {})
    ex.handleCellClick(createMockRow(), new Date(2026, 3, 10))

    await ex.handleSaveException({ override_type: 'L' })

    expect(exceptionStore.deleteException).toHaveBeenCalledWith('exc-1')
    expect(ex.showModifyModal.value).toBe(false)
    expect(state.alertComponent.value.show).toHaveBeenCalledWith(
      'Éxito',
      'Patrón restaurado correctamente',
      'success'
    )
    expect(alertStore.fetchAlerts).toHaveBeenCalledWith('svc-1')
  })

  it('handleSaveException crea excepción, marca celda recientemente modificada y la limpia tras 2s', async () => {
    vi.useFakeTimers()
    const ex = useShiftsExceptions(state, grid, {})
    const date = new Date(Date.UTC(2026, 3, 10))
    ex.handleCellClick(createMockRow(), date)

    await ex.handleSaveException({ override_type: 'Noche' })

    expect(exceptionStore.createException).toHaveBeenCalledWith({
      assignment_id: 'a-1',
      date: date.toISOString(),
      original_type: 'Largo',
      override_type: 'Noche',
      created_by: 'staff-admin-1'
    })
    expect(ex.isRecentlyModified('a-1', date)).toBe(true)
    expect(ex.showModifyModal.value).toBe(false)
    expect(state.alertComponent.value.show).toHaveBeenCalledWith(
      'Éxito',
      'Turno modificado correctamente',
      'success'
    )
    expect(alertStore.fetchAlerts).toHaveBeenCalledWith('svc-1')

    vi.advanceTimersByTime(2000)
    expect(ex.isRecentlyModified('a-1', date)).toBe(false)
  })

  it('handleSaveException y handleRestorePattern muestran error cuando el store falla', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(exceptionStore, 'createException').mockRejectedValueOnce(new Error('fail create'))
    const ex = useShiftsExceptions(state, grid, {})
    ex.handleCellClick(createMockRow(), new Date(2026, 3, 10))

    await ex.handleSaveException({ override_type: 'Noche' })
    expect(state.alertComponent.value.show).toHaveBeenCalledWith(
      'Error',
      'No se pudo modificar el turno',
      'error'
    )

    vi.spyOn(exceptionStore, 'findException').mockReturnValueOnce({ _id: 'exc-1' } as any)
    vi.spyOn(exceptionStore, 'deleteException').mockRejectedValueOnce(new Error('fail delete'))
    await ex.handleRestorePattern()
    expect(state.alertComponent.value.show).toHaveBeenCalledWith(
      'Error',
      'No se pudo restaurar el patrón',
      'error'
    )
    consoleSpy.mockRestore()
  })

  it('hasException delega en exceptionStore.findException', () => {
    const ex = useShiftsExceptions(state, grid, {})
    const date = new Date(2026, 3, 10)
    expect(ex.hasException('a-1', date)).toBe(false)

    vi.spyOn(exceptionStore, 'findException').mockReturnValueOnce({ _id: 'exc-2' } as any)
    expect(ex.hasException('a-1', date)).toBe(true)
  })
})
