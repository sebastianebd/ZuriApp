import type { useApiPrivate } from '../composables/useApi'
import type { AuditLog } from '../types/audit.types'
import { errorHandler } from '../utils/errorHandler'

const EXPORT_PAGE_LIMIT = 100
const MAX_EXPORT_PAGES = 100

export interface AuditFilterOptions {
  modules: string[]
  actions: string[]
}

export interface AuditLogsResponse {
  logs: AuditLog[]
  totalDocs: number
  totalPages: number
  currentPage: number
}

function buildAuditParams(
  page: number,
  limit: number,
  filters: Record<string, string>
): URLSearchParams {
  const params = new URLSearchParams()
  params.append('page', page.toString())
  params.append('limit', limit.toString())

  if (filters.module) params.append('module', filters.module)
  if (filters.action) params.append('action', filters.action)
  if (filters.userId) params.append('userId', filters.userId)
  if (filters.startDate) params.append('startDate', filters.startDate)
  if (filters.endDate) params.append('endDate', filters.endDate)

  return params
}

export const getAuditOptions = async (
  apiPrivate: ReturnType<typeof useApiPrivate>
): Promise<AuditFilterOptions> => {
  try {
    const { data } = await apiPrivate.get('/audit/options')
    return data
  } catch (error) {
    throw errorHandler(error)
  }
}

export const getAuditLogs = async (
  apiPrivate: ReturnType<typeof useApiPrivate>,
  page: number = 1,
  limit: number = 10,
  filters: Record<string, string> = {}
) => {
  try {
    const params = buildAuditParams(page, limit, filters)
    const { data } = await apiPrivate.get(`/audit?${params.toString()}`)
    return data
  } catch (error) {
    throw errorHandler(error)
  }
}

export const getLogsForExport = async (
  apiPrivate: ReturnType<typeof useApiPrivate>,
  filters: Record<string, string> = {}
): Promise<AuditLog[]> => {
  try {
    const allLogs: AuditLog[] = []
    let page = 1
    let totalPages = 1

    while (page <= totalPages && page <= MAX_EXPORT_PAGES) {
      const params = buildAuditParams(page, EXPORT_PAGE_LIMIT, filters)
      const { data } = await apiPrivate.get<AuditLogsResponse>(`/audit?${params.toString()}`)

      const pageLogs = Array.isArray(data?.logs) ? data.logs : []
      allLogs.push(...pageLogs)

      const reportedTotalPages = data?.totalPages
      totalPages =
        typeof reportedTotalPages === 'number' && reportedTotalPages > 0 ? reportedTotalPages : 1

      if (pageLogs.length === 0) break
      page += 1
    }

    return allLogs
  } catch (error) {
    throw errorHandler(error)
  }
}
