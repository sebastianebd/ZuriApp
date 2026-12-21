import { setActivePinia, createPinia } from 'pinia'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { useReplacementStore } from './replacement.store'
import * as ReplacementService from '../services/replacement.service'

vi.mock('../services/replacement.service', () => ({
  mostrarReemplazos: vi.fn(),
  crearReemplazo: vi.fn(),
  actualizarReemplazo: vi.fn(),
  eliminarReemplazo: vi.fn(),
  finalizarReemplazo: vi.fn(),
  anularReemplazo: vi.fn(),
  getGridReplacements: vi.fn(),
  obtenerInactivosPaginados: vi.fn(),
  procesarSustitucion: vi.fn(),
  mostrarHistorialUsuario: vi.fn(),
}))

vi.mock('./auth.store', () => ({
  useAuthStore: () => ({
    usePrivateApi: () => ({}),
  }),
}))

describe('Replacement Store - Filtro de Estados Anulados/Inactivos (TDD RED)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  const staffId = 'staff-omar-123'

  it('getFechasAusencia NO debe incluir fechas de reemplazos ANULADOS o CANCELADOS', () => {
    const store = useReplacementStore()

    const mockReplacements: any[] = [
      {
        _id: 'rep-1',
        id_saliente: staffId,
        rut_saliente: '11.111.111-1',
        fecha_inicio: '2026-09-21',
        fecha_termino: '2026-09-25',
        status: 'ANULADO', // Reemplazo anulado
      },
      {
        _id: 'rep-2',
        id_saliente: staffId,
        rut_saliente: '11.111.111-1',
        fecha_inicio: '2026-09-26',
        fecha_termino: '2026-09-30',
        status: 'CANCELADO', // Reemplazo cancelado
      },
      {
        _id: 'rep-3',
        id_saliente: staffId,
        rut_saliente: '11.111.111-1',
        fecha_inicio: '2026-09-01',
        fecha_termino: '2026-09-05',
        status: 'EN CURSO', // Reemplazo activo
      },
    ]

    const fechasAusencia = store.getFechasAusencia(staffId, mockReplacements)

    // Los días 21 al 30 de los reemplazos anulados/cancelados NO deben estar presentes
    expect(fechasAusencia).not.toContain('2026-09-21')
    expect(fechasAusencia).not.toContain('2026-09-25')
    expect(fechasAusencia).not.toContain('2026-09-26')
    expect(fechasAusencia).not.toContain('2026-09-30')

    // El reemplazo activo sí debe estar
    expect(fechasAusencia).toContain('2026-09-01')
    expect(fechasAusencia).toContain('2026-09-05')
  })

  it('getFechasOcupadas NO debe incluir fechas de reemplazos ANULADOS o CANCELADOS donde el staff es entrante', () => {
    const store = useReplacementStore()

    const mockReplacements: any[] = [
      {
        _id: 'rep-4',
        id_entrante: staffId,
        rut_entrante: '11.111.111-1',
        fecha_inicio: '2026-09-21',
        fecha_termino: '2026-09-25',
        status: 'ANULADO',
      },
      {
        _id: 'rep-5',
        id_entrante: staffId,
        rut_entrante: '11.111.111-1',
        fecha_inicio: '2026-09-10',
        fecha_termino: '2026-09-12',
        status: 'PENDIENTE',
      },
    ]

    const fechasOcupadas = store.getFechasOcupadas(staffId, mockReplacements)

    expect(fechasOcupadas).not.toContain('2026-09-21')
    expect(fechasOcupadas).toContain('2026-09-10')
  })

  it('checkConflicts debe excluir reemplazos ANULADOS, CANCELADOS o RECHAZADOS', async () => {
    const store = useReplacementStore()

    const mockResponse = {
      reemplazos: [
        {
          _id: 'rep-1',
          id_saliente: staffId,
          rut_saliente: '11.111.111-1',
          fecha_inicio: '2026-09-21',
          fecha_termino: '2026-09-25',
          status: 'ANULADO',
        },
        {
          _id: 'rep-2',
          id_saliente: staffId,
          rut_saliente: '11.111.111-1',
          fecha_inicio: '2026-09-01',
          fecha_termino: '2026-09-05',
          status: 'CONFIRMADO',
        },
      ],
    }

    vi.mocked(ReplacementService.mostrarReemplazos).mockResolvedValue(mockResponse as any)

    const conflicts = await store.checkConflicts({ search: '11.111.111-1' })

    expect(conflicts).toHaveLength(1)
    expect(conflicts[0]._id).toBe('rep-2')
    expect(conflicts.find((c) => c._id === 'rep-1')).toBeUndefined()
  })

  it('checkConflicts nunca solicita limit > 100 e itera múltiples páginas excluyendo anulados', async () => {
    const store = useReplacementStore()

    vi.mocked(ReplacementService.mostrarReemplazos)
      .mockResolvedValueOnce({
        reemplazos: [
          {
            _id: 'rep-p1-active',
            id_saliente: staffId,
            rut_saliente: '11.111.111-1',
            fecha_inicio: '2026-09-01T00:00:00.000Z',
            fecha_termino: '2026-09-05T00:00:00.000Z',
            status: 'EN CURSO',
          },
          {
            _id: 'rep-p1-cancelled',
            id_saliente: staffId,
            rut_saliente: '11.111.111-1',
            fecha_inicio: '2026-09-06',
            fecha_termino: '2026-09-07',
            status: 'CANCELADO',
          },
        ],
        pagination: {
          currentPage: 1,
          totalPages: 2,
          totalItems: 4,
          itemsPerPage: 100,
        },
      } as any)
      .mockResolvedValueOnce({
        reemplazos: [
          {
            _id: 'rep-p2-active',
            id_entrante: staffId,
            rut_entrante: '11.111.111-1',
            fecha_inicio: '2026-09-10T00:00:00.000Z',
            fecha_termino: '2026-09-12T00:00:00.000Z',
            status: 'CONFIRMADO',
          },
          {
            _id: 'rep-p2-rejected',
            id_entrante: staffId,
            rut_entrante: '11.111.111-1',
            fecha_inicio: '2026-09-15',
            fecha_termino: '2026-09-16',
            status: 'RECHAZADO',
          },
        ],
        pagination: {
          currentPage: 2,
          totalPages: 2,
          totalItems: 4,
          itemsPerPage: 100,
        },
      } as any)

    const conflicts = await store.checkConflicts({ search: '11.111.111-1' })

    expect(ReplacementService.mostrarReemplazos).toHaveBeenCalledTimes(2)
    expect(ReplacementService.mostrarReemplazos).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      expect.objectContaining({ page: 1, limit: 100 })
    )
    expect(ReplacementService.mostrarReemplazos).toHaveBeenNthCalledWith(
      2,
      expect.anything(),
      expect.objectContaining({ page: 2, limit: 100 })
    )
    for (const call of vi.mocked(ReplacementService.mostrarReemplazos).mock.calls) {
      expect(call[1]?.limit).toBeLessThanOrEqual(100)
    }

    expect(conflicts.map((c) => c._id)).toEqual(['rep-p1-active', 'rep-p2-active'])
    expect(conflicts[0].fecha_inicio).toBe('2026-09-01')
    expect(conflicts[1].fecha_termino).toBe('2026-09-12')
  })

  it('fetchAllActiveReplacementsBatched respeta el tope defensivo maxPages y pasa status', async () => {
    const store = useReplacementStore()

    vi.mocked(ReplacementService.mostrarReemplazos).mockImplementation(async (_api, params) => ({
      reemplazos: [{ _id: `rep-page-${params?.page}` }],
      pagination: {
        currentPage: params?.page ?? 1,
        totalPages: 50,
        totalItems: 5000,
        itemsPerPage: 100,
      },
    }))

    const result = await store.fetchAllActiveReplacementsBatched({ status: 'active', maxPages: 3 })

    expect(ReplacementService.mostrarReemplazos).toHaveBeenCalledTimes(3)
    expect(ReplacementService.mostrarReemplazos).toHaveBeenNthCalledWith(
      1,
      expect.anything(),
      { page: 1, limit: 100, status: 'active' }
    )
    expect(ReplacementService.mostrarReemplazos).toHaveBeenNthCalledWith(
      3,
      expect.anything(),
      { page: 3, limit: 100, status: 'active' }
    )
    expect(result.map((r) => r._id)).toEqual(['rep-page-1', 'rep-page-2', 'rep-page-3'])
  })

  it('fetchActiveReplacementsPaginated cubre estados Loading, Success, Empty y Error', async () => {
    const store = useReplacementStore()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.mocked(ReplacementService.mostrarReemplazos).mockResolvedValueOnce({
      reemplazos: [
        {
          _id: 'rep-10',
          fecha_inicio: '2026-04-01T00:00:00.000Z',
          fecha_termino: '2026-04-05T00:00:00.000Z',
          status: 'EN CURSO',
        },
      ],
      pagination: { currentPage: 2, totalPages: 3, totalItems: 25, itemsPerPage: 10 },
    } as any)

    const promise = store.fetchActiveReplacementsPaginated({
      page: 2,
      fechaInicio: new Date('2026-04-01T00:00:00.000Z'),
      fechaFin: new Date('2026-04-30T00:00:00.000Z'),
    })
    expect(store.cargando).toBe(true)
    await promise

    expect(store.cargando).toBe(false)
    expect(store.error).toBeNull()
    expect(store.hayReemplazos).toBe(true)
    expect(store.activeReplacements).toHaveLength(1)
    expect(store.activeReplacements[0].fecha_inicio).toBe('2026-04-01')
    expect(store.paginationInfo).toEqual({
      currentPage: 2,
      totalPages: 3,
      totalItems: 25,
      itemsPerPage: 10,
    })
    expect(store.totalReemplazos).toBe(25)
    expect(store.reemplazosFiltrados).toHaveLength(1)

    // Estado Empty (formato legacy array)
    vi.mocked(ReplacementService.mostrarReemplazos).mockResolvedValueOnce([] as any)
    await store.fetchActiveReplacementsPaginated({ page: 1 })
    expect(store.hayReemplazos).toBe(false)
    expect(store.activeReplacements).toEqual([])

    // Estado Error
    vi.mocked(ReplacementService.mostrarReemplazos).mockRejectedValueOnce(new Error('500'))
    await expect(store.fetchActiveReplacementsPaginated({ page: 1 })).rejects.toThrow('500')
    expect(store.cargando).toBe(false)
    expect(store.error).toBe('No se pudieron cargar los reemplazos.')

    consoleSpy.mockRestore()
  })

  it('fetchAllActiveReplacementsBatched maneja respuesta array simple y checkConflicts retorna [] en error', async () => {
    const store = useReplacementStore()

    vi.mocked(ReplacementService.mostrarReemplazos).mockResolvedValueOnce([{ _id: 'rep-arr' }] as any)
    const items = await store.fetchAllActiveReplacementsBatched()
    expect(items).toEqual([{ _id: 'rep-arr' }])

    vi.mocked(ReplacementService.mostrarReemplazos).mockRejectedValueOnce(new Error('boom'))
    const conflicts = await store.checkConflicts({ search: '11.111.111-1' })
    expect(conflicts).toEqual([])
    expect(store.error).toBe('No se pudieron verificar conflictos de reemplazo.')
  })

  it('fetchGridReplacements carga y normaliza fechas, y maneja error', async () => {
    const store = useReplacementStore()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.mocked(ReplacementService.getGridReplacements).mockResolvedValueOnce([
      {
        _id: 'grid-1',
        fecha_inicio: '2026-04-01T12:00:00.000Z',
        fecha_termino: '2026-04-10T12:00:00.000Z',
      },
    ] as any)

    await store.fetchGridReplacements({ fechaInicio: '2026-04-01', fechaFin: '2026-04-30' })
    expect(store.gridReplacements[0].fecha_inicio).toBe('2026-04-01')
    expect(store.cargando).toBe(false)

    vi.mocked(ReplacementService.getGridReplacements).mockRejectedValueOnce(new Error('grid fail'))
    await expect(
      store.fetchGridReplacements({ fechaInicio: '2026-04-01', fechaFin: '2026-04-30' })
    ).rejects.toThrow('grid fail')
    expect(store.error).toBe('No se pudieron cargar los reemplazos de la grilla.')
    consoleSpy.mockRestore()
  })

  it('fetchFinalizedPaginated actualiza registros y paginación y maneja error', async () => {
    const store = useReplacementStore()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.mocked(ReplacementService.obtenerInactivosPaginados).mockResolvedValueOnce({
      registros: [{ _id: 'fin-1' }],
      paginaActual: 1,
      totalPages: 4,
      totalRegistros: 40,
      limite: 10,
    } as any)

    await store.fetchFinalizedPaginated(
      { fechaInicio: new Date('2026-01-01T00:00:00.000Z'), servicio: 'svc-1' },
      1
    )
    expect(store.finalizedReplacements).toHaveLength(1)
    expect(store.finalizedPaginationInfo).toEqual({
      currentPage: 1,
      totalPages: 4,
      totalItems: 40,
      itemsPerPage: 10,
    })

    vi.mocked(ReplacementService.obtenerInactivosPaginados).mockRejectedValueOnce(new Error('hist fail'))
    await expect(store.fetchFinalizedPaginated({}, 1)).rejects.toThrow('hist fail')
    expect(store.error).toBe('No se pudo cargar el historial de reemplazos.')
    consoleSpy.mockRestore()
  })

  it('mostrarReemplazos (legacy) maneja formato paginado, array, fallback y error', async () => {
    const store = useReplacementStore()
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    vi.mocked(ReplacementService.mostrarReemplazos).mockResolvedValueOnce({
      reemplazos: [{ _id: 'l-1', fecha_inicio: '2026-04-02T00:00:00.000Z', fecha_termino: '2026-04-03T00:00:00.000Z' }],
    } as any)
    await store.mostrarReemplazos()
    expect(store.reemplazosActivos[0].fecha_inicio).toBe('2026-04-02')

    vi.mocked(ReplacementService.mostrarReemplazos).mockResolvedValueOnce([
      { _id: 'l-2', fecha_inicio: '2026-04-04', fecha_termino: '2026-04-05' },
    ] as any)
    await store.mostrarReemplazos()
    expect(store.reemplazosActivos[0]._id).toBe('l-2')

    vi.mocked(ReplacementService.mostrarReemplazos).mockResolvedValueOnce(null as any)
    await store.mostrarReemplazos()
    expect(store.reemplazosActivos).toEqual([])

    vi.mocked(ReplacementService.mostrarReemplazos).mockRejectedValueOnce(new Error('legacy fail'))
    await expect(store.mostrarReemplazos()).rejects.toThrow('legacy fail')
    expect(store.error).toBe('No se pudieron cargar los reemplazos.')
    consoleSpy.mockRestore()
  })

  it('ejecuta CRUD, corte anticipado, anulación y sustitución refrescando la página actual', async () => {
    const store = useReplacementStore()
    store.currentPage = 2
    vi.mocked(ReplacementService.mostrarReemplazos).mockResolvedValue({
      reemplazos: [],
      pagination: { currentPage: 2, totalPages: 2, totalItems: 0, itemsPerPage: 10 },
    } as any)

    vi.mocked(ReplacementService.crearReemplazo).mockResolvedValueOnce({ _id: 'new-1' } as any)
    await store.crearReemplazo({ _id: 'new-1' } as any)
    expect(ReplacementService.crearReemplazo).toHaveBeenCalledTimes(1)

    vi.mocked(ReplacementService.actualizarReemplazo).mockResolvedValueOnce({ _id: 'upd-1' } as any)
    await store.actualizarReemplazo('upd-1', { _id: 'upd-1' } as any)
    expect(ReplacementService.actualizarReemplazo).toHaveBeenCalledTimes(1)

    vi.mocked(ReplacementService.finalizarReemplazo).mockResolvedValueOnce({ _id: 'fin-1' } as any)
    await store.finalizarReemplazo('fin-1', '2026-04-20')
    expect(ReplacementService.finalizarReemplazo).toHaveBeenCalledWith(expect.anything(), 'fin-1', '2026-04-20')

    vi.mocked(ReplacementService.anularReemplazo).mockResolvedValueOnce({ _id: 'anu-1' } as any)
    await store.anularReemplazo('anu-1')
    expect(ReplacementService.anularReemplazo).toHaveBeenCalledWith(expect.anything(), 'anu-1')

    vi.mocked(ReplacementService.procesarSustitucion).mockResolvedValueOnce({ ok: true } as any)
    await store.procesarSustitucion({ id_registro_a: 'a-1' } as any)
    expect(ReplacementService.procesarSustitucion).toHaveBeenCalledTimes(1)

    expect(ReplacementService.mostrarReemplazos).toHaveBeenCalledTimes(5)

    vi.mocked(ReplacementService.mostrarHistorialUsuario).mockResolvedValueOnce([{ _id: 'h-1' }] as any)
    const hist = await store.mostrarHistorialUsuario('u-1')
    expect(hist).toEqual([{ _id: 'h-1' }])
  })

  it('setters de filtros, limpiarFiltros y clearState actualizan y reinician el estado', () => {
    const store = useReplacementStore()
    store.setFiltroServicio('svc-1')
    store.setFiltroRutSaliente('11.111.111-1')
    store.setFiltroRutEntrante('22.222.222-2')
    store.setFechaInicio('2026-04-01')
    store.setFechaFin('2026-04-30')

    expect(store.filtroServicio).toBe('svc-1')
    expect(store.filtroRutSaliente).toBe('11.111.111-1')
    expect(store.filtroRutEntrante).toBe('22.222.222-2')
    expect(store.fechaInicio).toBe('2026-04-01')
    expect(store.fechaFin).toBe('2026-04-30')

    store.currentPageReplacements = [{ _id: 'x' } as any]
    store.currentPage = 3
    store.totalPages = 5
    store.totalItems = 50
    store.error = 'err'

    store.clearState()
    expect(store.currentPageReplacements).toEqual([])
    expect(store.currentPage).toBe(1)
    expect(store.totalPages).toBe(1)
    expect(store.totalItems).toBe(0)
    expect(store.error).toBeNull()
    expect(store.filtroServicio).toBe('')
    expect(store.filtroEstado).toBe('active')
  })
})
