import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { AxiosError, AxiosHeaders } from 'axios'
import type { InternalAxiosRequestConfig } from 'axios'
import { axiosPrivateInstance } from '@/config/axios'
import {
  injectAuthCallbacks,
  setupAxiosInterceptors,
  resetInterceptors,
} from './useApi'

describe('useApi - Interceptor HTTP 401 vs 403', () => {
  const originalAdapter = axiosPrivateInstance.defaults.adapter
  const originalLocation = window.location
  let locationHref = 'http://localhost:5173/app/dashboard'

  beforeEach(() => {
    axiosPrivateInstance.interceptors.request.clear()
    axiosPrivateInstance.interceptors.response.clear()
    resetInterceptors()

    locationHref = 'http://localhost:5173/app/dashboard'
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        get href() {
          return locationHref
        },
        set href(val: string) {
          locationHref = val
        },
      },
    })
  })

  afterEach(() => {
    axiosPrivateInstance.defaults.adapter = originalAdapter
    axiosPrivateInstance.interceptors.request.clear()
    axiosPrivateInstance.interceptors.response.clear()
    resetInterceptors()
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    })
    vi.restoreAllMocks()
  })

  it('expone funciones de configuración de interceptores', () => {
    expect(typeof injectAuthCallbacks).toBe('function')
    expect(typeof setupAxiosInterceptors).toBe('function')
  })

  it('ante error 403 NO invoca refreshTokenFn ni logoutFn y rechaza el error original', async () => {
    const refreshMock = vi.fn().mockResolvedValue('new-token')
    const logoutMock = vi.fn().mockResolvedValue(undefined)

    injectAuthCallbacks(() => 'existing-token', refreshMock, logoutMock)
    setupAxiosInterceptors()

    const forbiddenError = new AxiosError(
      'Forbidden',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        status: 403,
        statusText: 'Forbidden',
        headers: {},
        config: { headers: new AxiosHeaders() } as InternalAxiosRequestConfig,
        data: { success: false, message: 'No tiene permisos' },
      }
    )

    axiosPrivateInstance.defaults.adapter = async (config) => {
      forbiddenError.config = config
      throw forbiddenError
    }

    await expect(axiosPrivateInstance.get('/protected-rbac')).rejects.toBe(forbiddenError)
    expect(refreshMock).not.toHaveBeenCalled()
    expect(logoutMock).not.toHaveBeenCalled()
    expect(locationHref).toBe('http://localhost:5173/app/dashboard')
  })

  it('ante error 401 invoca refreshTokenFn y reintenta la petición con el nuevo Bearer token', async () => {
    const refreshMock = vi.fn().mockResolvedValue('fresh-access-token')
    const logoutMock = vi.fn().mockResolvedValue(undefined)

    injectAuthCallbacks(() => 'expired-token', refreshMock, logoutMock)
    setupAxiosInterceptors()

    const receivedAuthHeaders: Array<string | undefined> = []
    let callCount = 0

    axiosPrivateInstance.defaults.adapter = async (config) => {
      callCount += 1
      receivedAuthHeaders.push(config.headers?.Authorization as string | undefined)

      if (callCount === 1) {
        throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config,
          data: { success: false, message: 'Token expirado' },
        })
      }

      return {
        data: { success: true, data: { ok: true } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      }
    }

    const res = await axiosPrivateInstance.get('/secure-resource')
    expect(res.data).toEqual({ success: true, data: { ok: true } })
    expect(refreshMock).toHaveBeenCalledTimes(1)
    expect(logoutMock).not.toHaveBeenCalled()
    expect(receivedAuthHeaders).toEqual([
      'Bearer expired-token',
      'Bearer fresh-access-token',
    ])
  })

  it('ante error 401 cuyo refreshTokenFn falla, invoca logoutFn y redirige a "/" (nunca "/login")', async () => {
    const refreshError = new Error('Refresh expired')
    const refreshMock = vi.fn().mockRejectedValue(refreshError)
    const logoutMock = vi.fn().mockResolvedValue(undefined)

    injectAuthCallbacks(() => 'expired-token', refreshMock, logoutMock)
    setupAxiosInterceptors()

    axiosPrivateInstance.defaults.adapter = async (config) => {
      throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config,
        data: { success: false, message: 'Token expirado' },
      })
    }

    await expect(axiosPrivateInstance.get('/secure-resource')).rejects.toBe(refreshError)
    expect(refreshMock).toHaveBeenCalledTimes(1)
    expect(logoutMock).toHaveBeenCalledTimes(1)
    expect(locationHref).toBe('/')
  })
})
