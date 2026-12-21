import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AxiosInstance } from 'axios'
import { getLogsForExport } from './audit.service'
import type { AuditLog } from '../types/audit.types'

function buildAuditLog(id: string, action = 'CREAR'): AuditLog {
  return {
    _id: id,
    action,
    module: 'FUNCIONARIOS',
    description: `Log ${id}`,
    details: null,
    accountId: 'acc-1',
    accountName: 'Admin Test',
    created_at: '2026-04-01T12:00:00.000Z'
  }
}

function createMockApi(getImpl: ReturnType<typeof vi.fn>): AxiosInstance {
  return {
    get: getImpl
  } as unknown as AxiosInstance
}

describe('audit.service - getLogsForExport', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('solicita limit=100 (<= 100), itera múltiples páginas preservando filtros y concatena logs', async () => {
    const page1Logs = [buildAuditLog('log-1'), buildAuditLog('log-2')]
    const page2Logs = [buildAuditLog('log-3', 'MODIFICAR')]

    const getMock = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          logs: page1Logs,
          totalDocs: 3,
          totalPages: 2,
          currentPage: 1
        }
      })
      .mockResolvedValueOnce({
        data: {
          logs: page2Logs,
          totalDocs: 3,
          totalPages: 2,
          currentPage: 2
        }
      })

    const apiPrivate = createMockApi(getMock)
    const filters = {
      module: 'FUNCIONARIOS',
      action: 'CREAR',
      userId: '507f1f77bcf86cd799439011',
      startDate: '2026-04-01',
      endDate: '2026-04-30'
    }

    const result = await getLogsForExport(apiPrivate, filters)

    expect(getMock).toHaveBeenCalledTimes(2)
    expect(result).toEqual([...page1Logs, ...page2Logs])

    for (let i = 0; i < getMock.mock.calls.length; i++) {
      const requestedUrl = String(getMock.mock.calls[i][0])
      expect(requestedUrl.startsWith('/audit?')).toBe(true)

      const query = new URLSearchParams(requestedUrl.split('?')[1])
      expect(Number(query.get('page'))).toBe(i + 1)
      expect(Number(query.get('limit'))).toBe(100)
      expect(Number(query.get('limit'))).toBeLessThanOrEqual(100)
      expect(query.get('module')).toBe(filters.module)
      expect(query.get('action')).toBe(filters.action)
      expect(query.get('userId')).toBe(filters.userId)
      expect(query.get('startDate')).toBe(filters.startDate)
      expect(query.get('endDate')).toBe(filters.endDate)
    }
  })

  it('realiza una sola llamada cuando totalPages es 1', async () => {
    const page1Logs = [buildAuditLog('log-only')]
    const getMock = vi.fn().mockResolvedValueOnce({
      data: {
        logs: page1Logs,
        totalDocs: 1,
        totalPages: 1,
        currentPage: 1
      }
    })

    const apiPrivate = createMockApi(getMock)
    const result = await getLogsForExport(apiPrivate, {})

    expect(getMock).toHaveBeenCalledTimes(1)
    const query = new URLSearchParams(String(getMock.mock.calls[0][0]).split('?')[1])
    expect(Number(query.get('limit'))).toBeLessThanOrEqual(100)
    expect(result).toEqual(page1Logs)
  })

  it('respeta el tope defensivo de 100 páginas si el servidor informa un totalPages excesivo', async () => {
    const getMock = vi.fn().mockImplementation((url: string) => {
      const query = new URLSearchParams(url.split('?')[1])
      const page = Number(query.get('page'))
      return Promise.resolve({
        data: {
          logs: [buildAuditLog(`log-p${page}`)],
          totalDocs: 50000,
          totalPages: 500,
          currentPage: page
        }
      })
    })

    const apiPrivate = createMockApi(getMock)
    const result = await getLogsForExport(apiPrivate, {})

    expect(getMock).toHaveBeenCalledTimes(100)
    expect(result).toHaveLength(100)
  })

  it('propaga el error cuando la petición falla', async () => {
    const getMock = vi.fn().mockRejectedValueOnce(new Error('Network error'))
    const apiPrivate = createMockApi(getMock)

    await expect(getLogsForExport(apiPrivate, {})).rejects.toThrow()
  })
})
