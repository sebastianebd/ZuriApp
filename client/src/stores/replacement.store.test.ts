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
  obtenerReemplazosGrilla: vi.fn(),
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
})
