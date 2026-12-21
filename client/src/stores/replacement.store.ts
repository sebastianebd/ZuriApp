import { defineStore } from 'pinia'
import * as ReplacementService from '../services/replacement.service'
import { useAuthStore } from './auth.store'
import { type ReplacementRegistration, type SubstitutionPayload } from '@/types/replacement.types'
import type { AxiosInstance } from 'axios'
import { getDatesInRange } from '@/utils/date-utils'

const REPLACEMENT_BATCH_LIMIT = 100
const MAX_REPLACEMENT_PAGES = 20

export const useReplacementStore = defineStore('replacement', {
  state: () => ({
    // Server-side pagination: only store current page
    currentPageReplacements: [] as ReplacementRegistration[],

    // Pagination metadata
    currentPage: 1,
    totalPages: 1,
    totalItems: 0,
    itemsPerPage: 10,

    // NEW: Finalized Replacements (Server-side Pagination)
    finalizedReplacements: [] as ReplacementRegistration[],
    finalizedPagination: {
      currentPage: 1,
      totalPages: 1,
      totalItems: 0,
      itemsPerPage: 10
    },

    // NEW: Grid Replacements (for the Shifts Grid)
    gridReplacements: [] as ReplacementRegistration[],

    // Legacy: Keep for backward compatibility
    reemplazosActivos: [] as ReplacementRegistration[],

    cargando: false as boolean,
    error: null as string | null,

    filtroRutSaliente: '' as string,
    filtroRutEntrante: '' as string,
    filtroServicio: '' as string,
    filtroEstado: 'active' as string,
    filtroMotivo: '' as string,
    fechaInicio: '' as string,
    fechaFin: '' as string
  }),

  // 🔎 GETTERS
  getters: {
    // Use current page replacements for display
    activeReplacements: (state) => state.currentPageReplacements,

    totalReemplazos: (state) => state.totalItems,
    hayReemplazos: (state) => state.currentPageReplacements.length > 0,

    // Pagination info
    paginationInfo: (state) => ({
      currentPage: state.currentPage,
      totalPages: state.totalPages,
      totalItems: state.totalItems,
      itemsPerPage: state.itemsPerPage
    }),

    finalizedPaginationInfo: (state) => state.finalizedPagination,

    getFechasOcupadas:
      (state) =>
      (funcionarioId: string, sourceData?: ReplacementRegistration[]): string[] => {
        const fechasOcupadasSet = new Set<string>()
        const data = sourceData || state.currentPageReplacements
        const getId = (val: any) => (val && typeof val === 'object' && val._id ? val._id : val)

        // 1. Filtrar los reemplazos donde este funcionario es el ENTRANTE (Ya está trabajando)
        const reemplazosDelFuncionario = data.filter(
          (r) =>
            !['ANULADO', 'CANCELADO', 'RECHAZADO'].includes((r.status || '').toUpperCase()) &&
            (String(getId(r.id_entrante)) === String(funcionarioId) ||
            r.rut_entrante === funcionarioId)
        )

        // 2. Expandir los rangos de fechas de cada reemplazo a días individuales
        reemplazosDelFuncionario.forEach((r) => {
          const fechasRango = getDatesInRange(r.fecha_inicio, r.fecha_termino)
          fechasRango.forEach((fecha) => fechasOcupadasSet.add(fecha))
        })

        // 3. Devolver la lista única de fechas ocupadas
        return Array.from(fechasOcupadasSet)
      },

    // NEW: Get dates where IStaff is SALIENTE (Absent)
    getFechasAusencia:
      (state) =>
      (funcionarioId: string, sourceData?: ReplacementRegistration[]): string[] => {
        const fechasAusenciaSet = new Set<string>()
        const data = sourceData || state.currentPageReplacements
        const getId = (val: any) => (val && typeof val === 'object' && val._id ? val._id : val)

        // 1. Filtrar reemplazos donde es SALIENTE
        const ausencias = data.filter(
          (r) =>
            !['ANULADO', 'CANCELADO', 'RECHAZADO'].includes((r.status || '').toUpperCase()) &&
            (String(getId(r.id_saliente)) === String(funcionarioId) ||
            r.rut_saliente === funcionarioId)
        )

        // 2. Expand ranges
        ausencias.forEach((r) => {
          const fechasRango = getDatesInRange(r.fecha_inicio, r.fecha_termino)
          fechasRango.forEach((fecha) => fechasAusenciaSet.add(fecha))
        })

        return Array.from(fechasAusenciaSet)
      },

    reemplazosFiltrados(state) {
      // Filtrado migrado al Backend para soportar paginación real.
      return state.currentPageReplacements
    }
  },

  actions: {
    async fetchActiveReplacementsPaginated(params: {
      page?: number
      limit?: number
      search?: string
      servicio?: string
      fechaInicio?: string | Date | null
      fechaFin?: string | Date | null
      rutSaliente?: string
      rutEntrante?: string
      status?: string
      motivo?: string
    }) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      // Helper to format Date to YYYY-MM-DD safely
      const formatDate = (val: string | Date | null | undefined) => {
        if (!val) return undefined
        if (typeof val === 'string') return val
        return val.toISOString().split('T')[0]
      }

      const queryParams = {
        ...params,
        status: params.status !== undefined ? params.status : (this.filtroEstado || undefined),
        motivo: params.motivo !== undefined ? params.motivo : (this.filtroMotivo || undefined),
        fechaInicio: formatDate(params.fechaInicio),
        fechaFin: formatDate(params.fechaFin)
      }

      try {
        const response = await ReplacementService.mostrarReemplazos(apiPrivate, queryParams)

        // Check if response has pagination structure
        if (response.reemplazos && response.pagination) {
          // Server-side pagination response
          this.currentPageReplacements = response.reemplazos.map((r: ReplacementRegistration) => ({
            ...r,
            fecha_inicio: String(r.fecha_inicio).slice(0, 10),
            fecha_termino: String(r.fecha_termino).slice(0, 10)
          }))

          // Update pagination metadata
          this.currentPage = response.pagination.currentPage
          this.totalPages = response.pagination.totalPages
          this.totalItems = response.pagination.totalItems
          this.itemsPerPage = response.pagination.itemsPerPage
        } else {
          // Legacy response (array)
          this.currentPageReplacements = response.map((r: ReplacementRegistration) => ({
            ...r,
            fecha_inicio: String(r.fecha_inicio).slice(0, 10),
            fecha_termino: String(r.fecha_termino).slice(0, 10)
          }))
        }

        return response
      } catch (error: any) {
        console.error('Error al mostrar reemplazos:', error)
        this.error = 'No se pudieron cargar los reemplazos.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    async fetchAllActiveReplacementsBatched(params?: {
      status?: string
      maxPages?: number
    }): Promise<ReplacementRegistration[]> {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      const maxPages = Math.max(1, params?.maxPages ?? MAX_REPLACEMENT_PAGES)
      const baseQuery: { limit: number; status?: string } = {
        limit: REPLACEMENT_BATCH_LIMIT,
        ...(params?.status ? { status: params.status } : {})
      }

      const extractItems = (res: any): ReplacementRegistration[] => {
        if (Array.isArray(res)) return res
        if (Array.isArray(res?.reemplazos)) return res.reemplazos
        if (Array.isArray(res?.data?.reemplazos)) return res.data.reemplazos
        return []
      }

      const firstResponse = await ReplacementService.mostrarReemplazos(apiPrivate, {
        page: 1,
        ...baseQuery
      })

      const allReplacements: ReplacementRegistration[] = [...extractItems(firstResponse)]

      if (Array.isArray(firstResponse)) {
        return allReplacements
      }

      const reportedTotalPages = Number(firstResponse?.pagination?.totalPages) || 1
      const totalPages = Math.min(reportedTotalPages, maxPages)

      for (let page = 2; page <= totalPages; page++) {
        const pageResponse = await ReplacementService.mostrarReemplazos(apiPrivate, {
          page,
          ...baseQuery
        })
        allReplacements.push(...extractItems(pageResponse))
      }

      return allReplacements
    },

    // 🚀 NEW: Check conflicts without mutating state (for Modals)
    async checkConflicts(params: { search: string; limit?: number }) {
      const searchTerm = params.search

      // Helper: Normalize RUT (remove dots, lowercase) for comparison
      const normalize = (val: string | undefined | null) => {
        if (!val) return ''
        return String(val).replace(/\./g, '').trim().toLowerCase()
      }

      const normalizedSearch = normalize(searchTerm)

      try {
        // Fetch active replacements in <= 100 batches to manually filter client-side
        // This ensures we find records where the IStaff is 'Entrante', which might be missed by backend search.
        const allReplacements = await this.fetchAllActiveReplacementsBatched()

        // Filter: Exclude cancelled/annulled/rejected and match normalized RUT or ID in either role
        const matches = allReplacements.filter((r) => {
          if (['ANULADO', 'CANCELADO', 'RECHAZADO'].includes((r.status || '').toUpperCase())) {
            return false
          }
          const sRut = normalize(r.rut_saliente)
          const eRut = normalize(r.rut_entrante)
          const sId = String(r.id_saliente)
          const eId = String(r.id_entrante)

          return (
            sRut === normalizedSearch ||
            eRut === normalizedSearch ||
            sId === searchTerm || // ID match (case sensitive usually fine, but strictly equal)
            eId === searchTerm
          )
        })

        return matches.map((r) => ({
          ...r,
          fecha_inicio: String(r.fecha_inicio).slice(0, 10),
          fecha_termino: String(r.fecha_termino).slice(0, 10)
        }))
      } catch {
        this.error = 'No se pudieron verificar conflictos de reemplazo.'
        return []
      }
    },

    async fetchGridReplacements(params: {
      fechaInicio: string
      fechaFin: string
      servicio?: string
    }) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      try {
        const response = await ReplacementService.getGridReplacements(apiPrivate, params)
        this.gridReplacements = response.map((r: ReplacementRegistration) => ({
          ...r,
          fecha_inicio: String(r.fecha_inicio).slice(0, 10),
          fecha_termino: String(r.fecha_termino).slice(0, 10)
        }))
        return response
      } catch (error: any) {
        console.error('Error al cargar reemplazos de grilla:', error)
        this.error = 'No se pudieron cargar los reemplazos de la grilla.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    // New: Fetch paginated FINALIZED replacements (History)
    async fetchFinalizedPaginated(
      filtros: {
        rutSaliente?: string
        rutEntrante?: string
        fechaInicio?: string | Date | null
        fechaFin?: string | Date | null
        servicio?: string
      },
      page: number = 1
    ) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      const formatDate = (val: string | Date | null | undefined) => {
        if (!val) return undefined
        if (typeof val === 'string') return val
        return val.toISOString().split('T')[0]
      }

      const formattedFiltros = {
        ...filtros,
        fechaInicio: formatDate(filtros.fechaInicio),
        fechaFin: formatDate(filtros.fechaFin)
      }

      try {
        const response = await ReplacementService.obtenerInactivosPaginados(
          apiPrivate,
          formattedFiltros,
          page,
          this.finalizedPagination.itemsPerPage
        )

        // Update AuthState
        this.finalizedReplacements = response.registros || []
        this.finalizedPagination = {
          currentPage: response.paginaActual,
          totalPages: response.totalPages,
          totalItems: response.totalRegistros,
          itemsPerPage: response.limite
        }

        return response
      } catch (error: any) {
        console.error('Error fetching finalized replacements:', error)
        this.error = 'No se pudo cargar el historial de reemplazos.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    // Legacy: Keep for backward compatibility
    async mostrarReemplazos() {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      try {
        const data = await ReplacementService.mostrarReemplazos(apiPrivate)

        // Handle both response formats:
        // 1. New paginated format: { reemplazos: [...], pagination: {...} }
        // 2. Old array format: [...]
        let reemplazosArray: ReplacementRegistration[]

        if (data && typeof data === 'object' && 'reemplazos' in data) {
          // New paginated response
          reemplazosArray = data.reemplazos
        } else if (Array.isArray(data)) {
          // Old array response
          reemplazosArray = data
        } else {
          // Fallback to empty array
          reemplazosArray = []
        }

        this.reemplazosActivos = reemplazosArray.map((r: ReplacementRegistration) => ({
          ...r,
          fecha_inicio: String(r.fecha_inicio).slice(0, 10),
          fecha_termino: String(r.fecha_termino).slice(0, 10)
        }))

        return data
      } catch (error: any) {
        console.error('Error al mostrar reemplazos:', error)
        this.error = 'No se pudieron cargar los reemplazos.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    //ESTA FUNCION ES PARA FINALIZAR (ANTICIPADAMENTE) REEMPLAZO NO ELIMINAR
    async finalizarReemplazo(reemplazoId: string, fechaTermino?: string) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      try {
        const data = await ReplacementService.finalizarReemplazo(
          apiPrivate,
          reemplazoId,
          fechaTermino
        )
        // Refresh current page after finalization
        await this.fetchActiveReplacementsPaginated({ page: this.currentPage })
        return data
      } catch (error: any) {
        console.error('Error al finalizar reemplazo:', error)
        this.error = 'No se pudo finalizar el reemplazo.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    async anularReemplazo(reemplazoId: string) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      try {
        const data = await ReplacementService.anularReemplazo(apiPrivate, reemplazoId)
        // Refresh current page after annulment
        await this.fetchActiveReplacementsPaginated({ page: this.currentPage })
        return data
      } catch (error: any) {
        console.error('Error al anular reemplazo:', error)
        this.error = 'No se pudo anular el reemplazo.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    async crearReemplazo(payload: ReplacementRegistration) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      try {
        const data = await ReplacementService.crearReemplazo(payload, apiPrivate)
        // Refresh current page after creation
        await this.fetchActiveReplacementsPaginated({ page: this.currentPage })
        return data
      } catch (error: any) {
        console.error('Error al crear reemplazo:', error)
        this.error = 'No se pudo crear el reemplazo.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    async actualizarReemplazo(reemplazoId: string, payload: ReplacementRegistration) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      try {
        const data = await ReplacementService.actualizarReemplazo(apiPrivate, reemplazoId, payload)
        // Refresh current page after update
        await this.fetchActiveReplacementsPaginated({ page: this.currentPage })
        return data
      } catch (error: any) {
        console.error('Error al actualizar reemplazo:', error)
        this.error = 'No se pudo actualizar el reemplazo.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    async procesarSustitucion(payload: SubstitutionPayload) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      try {
        const data = await ReplacementService.procesarSustitucion(apiPrivate, payload)
        // Refresh current page after substitution
        await this.fetchActiveReplacementsPaginated({ page: this.currentPage })
        return data
      } catch (error: any) {
        console.error('Error al procesar sustitución:', error)
        this.error = 'No se pudo procesar la sustitución.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    async mostrarHistorialUsuario(userId: string) {
      const authStore = useAuthStore()
      const apiPrivate: AxiosInstance = authStore.usePrivateApi()
      this.cargando = true
      this.error = null

      try {
        const data = await ReplacementService.mostrarHistorialUsuario(apiPrivate, userId)
        return data
      } catch (error: any) {
        console.error('Error al mostrar historial de usuario:', error)
        this.error = 'No se pudo cargar el historial del usuario.'
        throw error
      } finally {
        this.cargando = false
      }
    },

    setFiltroServicio(servicio: string) {
      this.filtroServicio = servicio
    },

    setFiltroRutSaliente(rut: string) {
      this.filtroRutSaliente = rut
    },

    setFiltroRutEntrante(rut: string) {
      this.filtroRutEntrante = rut
    },

    setFechaInicio(fecha: string) {
      this.fechaInicio = fecha
    },

    setFechaFin(fecha: string) {
      this.fechaFin = fecha
    },

    limpiarFiltros() {
      this.filtroServicio = ''
      this.filtroRutSaliente = ''
      this.filtroRutEntrante = ''
      this.fechaInicio = ''
      this.fechaFin = ''
      this.filtroEstado = 'active'
      this.filtroMotivo = ''
    },

    clearState() {
      this.currentPageReplacements = []
      this.currentPage = 1
      this.totalPages = 1
      this.totalItems = 0
      this.cargando = false
      this.error = null
      this.limpiarFiltros()
    }
  }
})
