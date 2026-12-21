import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { useShiftsGrid } from '../useShiftsGrid'
import { useTurnAssignmentStore } from '@/stores/turn-assignment.store'
import { useReplacementStore } from '@/stores/replacement.store'
import { useTurnTypeStore } from '@/stores/turn-type.store'
import { useTurnSiglaStore } from '@/stores/turn-sigla.store'
import { useShiftExceptionStore } from '@/stores/shift-exception.store'
import { useServiceStore } from '@/stores/service.store'
import type { TurnAssignment } from '@/types/turn.types'
import type { ReplacementRegistration } from '@/types/replacement.types'

vi.mock('@/plugins/socket', () => ({
  socket: { on: vi.fn(), off: vi.fn(), emit: vi.fn(), connect: vi.fn(), disconnect: vi.fn() }
}))

function createMockState(overrides: Record<string, unknown> = {}) {
  return {
    selectedService: ref<string | null>('svc-urgencia'),
    currentYear: ref(2026),
    currentMonth: ref(3), // Abril (0-indexed)
    ...overrides
  }
}

describe('useShiftsGrid', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()

    const serviceStore = useServiceStore()
    serviceStore.services = [
      { _id: 'svc-urgencia', nombre: 'Urgencia' } as any,
      { _id: 'svc-uti', nombre: 'UTI' } as any
    ]

    const turnSiglaStore = useTurnSiglaStore()
    turnSiglaStore.siglas = [
      {
        _id: 'sig-1',
        sigla: 'L',
        nombre: 'Largo',
        color: '#3498db',
        turno_entrada: '08:00',
        turno_salida: '20:00'
      },
      {
        _id: 'sig-2',
        sigla: 'N',
        nombre: 'Noche',
        color: '#2c3e50',
        descripcion: 'Turno nocturno'
      },
      {
        _id: 'sig-3',
        sigla: 'X',
        nombre: 'Libre',
        color: '#95a5a6'
      },
      {
        _id: 'sig-4',
        sigla: 'LM',
        nombre: 'Licencia Medica',
        color: '#e74c3c'
      }
    ] as any

    const turnTypeStore = useTurnTypeStore()
    turnTypeStore.turnTypes = [
      {
        _id: 'tt-4t',
        nombre: 'Cuarto Turno',
        secuencia: [
          { sigla: 'L', color: '#111111' },
          { sigla: 'N', color: '#222222' },
          { sigla: 'X', color: '#333333' },
          { sigla: 'X', color: '#333333' }
        ]
      }
    ] as any
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('retorna filteredShifts vacío cuando no hay servicio seleccionado', () => {
    const state = createMockState({ selectedService: ref(null) })
    const grid = useShiftsGrid(state, {})
    expect(grid.filteredShifts.value).toEqual([])
  })

  it('construye filas a partir de TurnAssignment con patrón de turnTypeStore y ordena alfabéticamente', () => {
    const assignmentStore = useTurnAssignmentStore()
    assignmentStore.assignments = [
      {
        _id: 'a-2',
        staffId: {
          _id: 'u-2',
          firstName: 'Zoe',
          lastName: 'Rojas',
          positionId: { name: 'TENS' }
        },
        service: 'svc-urgencia',
        turn_type: 'Cuarto Turno',
        start_date: '2026-04-01',
        end_date: '2026-04-30'
      },
      {
        _id: 'a-1',
        staffId: {
          _id: 'u-1',
          firstName: 'Ana',
          lastName: 'Perez',
          positionId: { name: 'Enfermera' }
        },
        service: 'svc-urgencia',
        turn_type: 'Cuarto Turno',
        start_date: '2026-04-01',
        end_date: '2026-04-30'
      },
      {
        _id: 'a-other-svc',
        staffId: {
          _id: 'u-3',
          firstName: 'Bruno',
          lastName: 'Diaz',
          positionId: { name: 'Enfermero' }
        },
        service: 'svc-uti',
        turn_type: 'Cuarto Turno',
        start_date: '2026-04-01',
        end_date: '2026-04-30'
      }
    ] as unknown as TurnAssignment[]

    const state = createMockState()
    const grid = useShiftsGrid(state, {})

    expect(grid.filteredShifts.value).toHaveLength(2)
    expect(grid.filteredShifts.value.map((r) => r.nombre)).toEqual(['Ana', 'Zoe'])

    const anaRow = grid.filteredShifts.value[0]
    const shiftDay1 = anaRow.getShift(new Date(2026, 3, 1))
    expect(shiftDay1).toMatchObject({
      sigla: 'L',
      color: '#3498db',
      assignmentId: 'a-1',
      assignmentName: 'Cuarto Turno',
      baseSigla: 'L',
      availableSiglas: ['L', 'N', 'X']
    })

    const shiftDay2 = anaRow.getShift(new Date(2026, 3, 2))
    expect(shiftDay2?.sigla).toBe('N')

    // Fuera de rango
    expect(anaRow.getShift(new Date(2026, 2, 31))).toBeNull()
    expect(anaRow.getShift(new Date(2026, 4, 1))).toBeNull()
  })

  it('usa snapshot_secuencia cuando la asignación la define y aplica excepciones manuales', () => {
    const assignmentStore = useTurnAssignmentStore()
    assignmentStore.assignments = [
      {
        _id: 'a-snap',
        staffId: {
          _id: 'u-snap',
          firstName: 'Carlos',
          lastName: 'Soto',
          roleId: { name: 'Kinesiologo' }
        },
        service: 'svc-urgencia',
        turn_type: 'Personalizado',
        start_date: '2026-04-01',
        end_date: '2026-04-30',
        snapshot_secuencia: [
          { sigla: 'N', color: '#abcdef' },
          { sigla: 'X' }
        ]
      }
    ] as unknown as TurnAssignment[]

    const exceptionStore = useShiftExceptionStore()
    vi.spyOn(exceptionStore, 'findException').mockImplementation((id, date) => {
      if (id === 'a-snap' && date.getDate() === 1) {
        return { _id: 'exc-1', override_type: 'Licencia Medica' } as any
      }
      return undefined
    })

    const state = createMockState()
    const grid = useShiftsGrid(state, {})
    const row = grid.filteredShifts.value[0]

    expect(row.cargo).toBe('Kinesiologo')

    const day1 = row.getShift(new Date(2026, 3, 1))
    expect(day1).toMatchObject({
      sigla: 'LM',
      color: '#e74c3c',
      baseSigla: 'N',
      assignmentId: 'a-snap'
    })

    const day2 = row.getShift(new Date(2026, 3, 2))
    expect(day2).toMatchObject({
      sigla: 'X',
      color: '#95a5a6'
    })
  })

  it('prioriza reemplazos de grilla sobre asignaciones base y resuelve cargo desde objeto o fallback', () => {
    const replacementStore = useReplacementStore()
    replacementStore.gridReplacements = [
      {
        _id: 'rep-1',
        id_negocio: 'R-2026-001',
        id_entrante: { _id: 'u-rep-1', positionId: { name: 'Enfermera Reemplazo' } } as any,
        nombre_entrante: 'Maria',
        apellido_entrante: 'Lopez',
        servicio: 'svc-urgencia',
        tipo_turno: 'Cuarto Turno',
        tipo_cargo: 'Enfermera',
        fecha_inicio: '2026-04-05',
        fecha_termino: '2026-04-10',
        status: 'EN CURSO'
      },
      {
        _id: 'rep-2',
        id_negocio: 'R-2026-002',
        id_entrante: 'u-rep-2',
        nombre_entrante: 'Pedro',
        apellido_entrante: 'Gomez',
        servicio: 'svc-urgencia',
        tipo_turno: 'Cuarto Turno',
        tipo_cargo: 'TENS',
        fecha_inicio: '2026-04-01',
        fecha_termino: '2026-04-03',
        status: 'CONFIRMADO'
      }
    ] as unknown as ReplacementRegistration[]

    const assignmentStore = useTurnAssignmentStore()
    assignmentStore.assignments = [
      {
        _id: 'a-dup',
        staffId: {
          _id: 'u-rep-1',
          firstName: 'Maria',
          lastName: 'Lopez',
          positionId: { name: 'Enfermera Base' }
        },
        service: 'svc-urgencia',
        turn_type: 'Cuarto Turno',
        start_date: '2026-04-01',
        end_date: '2026-04-30'
      }
    ] as unknown as TurnAssignment[]

    const exceptionStore = useShiftExceptionStore()
    vi.spyOn(exceptionStore, 'findException').mockImplementation((id, date) => {
      if (id === 'rep-1' && date.getDate() === 6) {
        return { _id: 'exc-rep', override_type: 'Libre' } as any
      }
      return undefined
    })

    const state = createMockState()
    const grid = useShiftsGrid(state, {})

    // Maria no debe duplicarse (prioridad al reemplazo)
    expect(grid.filteredShifts.value).toHaveLength(2)

    const mariaRow = grid.filteredShifts.value.find((r) => r._id === 'rep-1')!
    expect(mariaRow.cargo).toBe('Enfermera Reemplazo')

    const mariaShiftDay5 = mariaRow.getShift(new Date(2026, 3, 5))
    expect(mariaShiftDay5).toMatchObject({
      sigla: 'L',
      replacementCode: 'R-2026-001',
      assignmentId: 'rep-1'
    })

    const mariaShiftDay6 = mariaRow.getShift(new Date(2026, 3, 6))
    expect(mariaShiftDay6).toMatchObject({
      sigla: 'X',
      replacementCode: 'R-2026-001',
      baseSigla: 'N'
    })

    // Fuera de rango de reemplazo
    expect(mariaRow.getShift(new Date(2026, 3, 1))).toBeNull()

    const pedroRow = grid.filteredShifts.value.find((r) => r._id === 'rep-2')!
    expect(pedroRow.cargo).toBe('Sin Cargo')
  })

  it('aplica filtros externos en historyMode (service, cargo, shiftType)', () => {
    const replacementStore = useReplacementStore()
    replacementStore.gridReplacements = [
      {
        _id: 'rep-h1',
        id_entrante: 'u-h1',
        nombre_entrante: 'Elena',
        apellido_entrante: 'Mora',
        servicio: 'svc-uti',
        tipo_turno: 'Cuarto Turno',
        tipo_cargo: 'TENS',
        fecha_inicio: '2026-04-01',
        fecha_termino: '2026-04-15'
      },
      {
        _id: 'rep-h2',
        id_entrante: 'u-h2',
        nombre_entrante: 'Diego',
        apellido_entrante: 'Vega',
        servicio: 'svc-uti',
        tipo_turno: 'Diurno',
        tipo_cargo: 'Enfermera',
        fecha_inicio: '2026-04-01',
        fecha_termino: '2026-04-15'
      }
    ] as unknown as ReplacementRegistration[]

    const assignmentStore = useTurnAssignmentStore()
    assignmentStore.assignments = [
      {
        _id: 'a-h1',
        staffId: {
          _id: 'u-h3',
          firstName: 'Luis',
          lastName: 'Rios',
          positionId: { name: 'Enfermera' }
        },
        service: 'svc-uti',
        turn_type: 'Cuarto Turno',
        start_date: '2026-04-01',
        end_date: '2026-04-30'
      }
    ] as unknown as TurnAssignment[]

    const state = createMockState({ selectedService: ref(null) })
    const grid = useShiftsGrid(state, {
      historyMode: true,
      externalFilters: {
        service: 'svc-uti',
        cargo: 'TENS',
        shiftType: 'Cuarto Turno'
      }
    })

    expect(grid.filteredShifts.value).toHaveLength(1)
    expect(grid.filteredShifts.value[0]._id).toBe('rep-h1')
  })

  it('retorna null en getShift cuando el patrón no existe', () => {
    const assignmentStore = useTurnAssignmentStore()
    assignmentStore.assignments = [
      {
        _id: 'a-no-pat',
        staffId: { _id: 'u-np', firstName: 'Sofia', lastName: 'Vera' },
        service: 'svc-urgencia',
        turn_type: 'Inexistente',
        start_date: '2026-04-01',
        end_date: '2026-04-30'
      }
    ] as unknown as TurnAssignment[]

    const grid = useShiftsGrid(createMockState(), {})
    expect(grid.filteredShifts.value[0].getShift(new Date(2026, 3, 2))).toBeNull()
  })

  it('mapEnumToSigla resuelve por nombre, sigla o fallback inicial', () => {
    const grid = useShiftsGrid(createMockState(), {})
    expect(grid.mapEnumToSigla('largo')).toEqual({ sigla: 'L', color: '#3498db' })
    expect(grid.mapEnumToSigla('N')).toEqual({ sigla: 'N', color: '#2c3e50' })
    expect(grid.mapEnumToSigla('Desconocido')).toEqual({ sigla: 'D' })
  })

  it('genera estilos, clases y tooltips incluyendo horario, descripción, código y excepción', () => {
    const exceptionStore = useShiftExceptionStore()
    vi.spyOn(exceptionStore, 'findException').mockImplementation((id, date) => {
      if (id === 'a-1' && date.getDate() === 1) return { _id: 'e1' } as any
      return undefined
    })

    const grid = useShiftsGrid(createMockState(), {})

    expect(grid.getShiftStyle(null)).toEqual({})
    expect(grid.getShiftStyle({ sigla: 'L', color: '#3498db' })).toEqual({
      backgroundColor: '#3498db'
    })
    expect(grid.getShiftClass({ sigla: 'L', color: '#3498db' })).toBe('shift-custom-color')
    expect(grid.getShiftClass(null)).toBe('')

    const rowBase = {
      _id: 'a-1',
      userId: 'u-1',
      nombre: 'ANA',
      apellido: 'PEREZ',
      cargo: 'TENS',
      servicio: 'svc-urgencia',
      tipo_turno: 'Cuarto Turno',
      fecha_inicio: '2026-04-01'
    }

    expect(grid.getShiftTooltip({ ...rowBase, getShift: () => null }, new Date(2026, 3, 1))).toBe(
      ''
    )

    const tooltipWithException = grid.getShiftTooltip(
      {
        ...rowBase,
        getShift: () => ({
          sigla: 'L',
          assignmentId: 'a-1',
          assignmentName: 'cuarto turno',
          replacementCode: 'R-99'
        })
      },
      new Date(2026, 3, 1)
    )
    expect(tooltipWithException).toContain('Ana Perez')
    expect(tooltipWithException).toContain('Turno: Largo')
    expect(tooltipWithException).toContain('08:00 - 20:00')
    expect(tooltipWithException).toContain('(Patrón: Cuarto Turno)')
    expect(tooltipWithException).toContain('R-99')
    expect(tooltipWithException).toContain('Excepción manual')

    const tooltipDesc = grid.getShiftTooltip(
      {
        ...rowBase,
        getShift: () => ({ sigla: 'N', assignmentId: 'a-1' })
      },
      new Date(2026, 3, 2)
    )
    expect(tooltipDesc).toContain('Turno nocturno')

    const tooltipUnknown = grid.getShiftTooltip(
      {
        ...rowBase,
        getShift: () => ({ sigla: 'ZZZ', assignmentId: 'a-1' })
      },
      new Date(2026, 3, 2)
    )
    expect(tooltipUnknown).toContain('Turno: ZZZ')
  })

  it('evalúa correctamente isToday, isWeekend e isEditableDate', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 3, 15, 10, 0, 0)) // Miércoles 15 abril 2026

    const grid = useShiftsGrid(createMockState(), {})

    expect(grid.isToday(new Date(2026, 3, 15))).toBe(true)
    expect(grid.isToday(new Date(2026, 3, 16))).toBe(false)

    expect(grid.isWeekend(new Date(2026, 3, 18))).toBe(true) // Sábado
    expect(grid.isWeekend(new Date(2026, 3, 19))).toBe(true) // Domingo
    expect(grid.isWeekend(new Date(2026, 3, 15))).toBe(false) // Miércoles

    expect(grid.isEditableDate(new Date(2026, 3, 1))).toBe(true)
    expect(grid.isEditableDate(new Date(2026, 4, 1))).toBe(true)
    expect(grid.isEditableDate(new Date(2026, 2, 31))).toBe(false)
  })
})
