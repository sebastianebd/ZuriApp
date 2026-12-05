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

  it('ante 401 con refresh fallido, POST /auth/logout (401) NO envía Authorization expirado, evita recursión y redirige a "/"', async () => {
    const refreshError = new Error('Refresh expired')
    const refreshMock = vi.fn().mockRejectedValue(refreshError)
    const logoutAuthHeaders: Array<string | undefined> = []
    let logoutCalls = 0

    const logoutMock = vi.fn(async () => {
      try {
        await axiosPrivateInstance.post('/auth/logout')
      } catch {
        // Simula el catch local de auth.store.ts tras fallo de /auth/logout
      }
    })

    injectAuthCallbacks(() => 'expired-token', refreshMock, logoutMock)
    setupAxiosInterceptors()

    axiosPrivateInstance.defaults.adapter = async (config) => {
      if (config.url?.includes('/auth/logout')) {
        logoutCalls += 1
        logoutAuthHeaders.push(config.headers?.Authorization as string | undefined)

        // Guarda anti-loop infinito para que el test falle rápido en RED si hay recursión
        if (logoutCalls > 3) {
          throw new AxiosError('Loop guard', 'ERR_BAD_RESPONSE', config, undefined, {
            status: 500,
            statusText: 'Internal Server Error',
            headers: {},
            config,
            data: { success: false, message: 'Recursion guard triggered' },
          })
        }

        throw new AxiosError('Unauthorized logout', 'ERR_BAD_REQUEST', config, undefined, {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config,
          data: { success: false, message: 'Token expirado' },
        })
      }

      throw new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config,
        data: { success: false, message: 'Token expirado' },
      })
    }

    await expect(axiosPrivateInstance.get('/secure-resource')).rejects.toBe(refreshError)
    expect(logoutAuthHeaders).toEqual([undefined])
    expect(refreshMock).toHaveBeenCalledTimes(1)
    expect(logoutMock).toHaveBeenCalledTimes(1)
    expect(locationHref).toBe('/')
  })

  it('en logout manual POST /auth/logout que responde 401, mantiene Authorization, NO dispara refresh ni logout y rechaza el 401 original', async () => {
    const refreshMock = vi.fn().mockResolvedValue('new-token')
    const logoutMock = vi.fn().mockResolvedValue(undefined)
    let receivedAuthHeader: string | undefined

    injectAuthCallbacks(() => 'active-token', refreshMock, logoutMock)
    setupAxiosInterceptors()

    const logout401Error = new AxiosError(
      'Unauthorized logout',
      'ERR_BAD_REQUEST',
      undefined,
      undefined,
      {
        status: 401,
        statusText: 'Unauthorized',
        headers: {},
        config: { headers: new AxiosHeaders() } as InternalAxiosRequestConfig,
        data: { success: false, message: 'Sesión ya expirada' },
      }
    )

    axiosPrivateInstance.defaults.adapter = async (config) => {
      receivedAuthHeader = config.headers?.Authorization as string | undefined
      logout401Error.config = config
      throw logout401Error
    }

    await expect(axiosPrivateInstance.post('/auth/logout')).rejects.toBe(logout401Error)
    expect(receivedAuthHeader).toBe('Bearer active-token')
    expect(refreshMock).not.toHaveBeenCalled()
    expect(logoutMock).not.toHaveBeenCalled()
    expect(locationHref).toBe('http://localhost:5173/app/dashboard')
  })

  it('reconoce variantes de URL de logout (auth/logout, query string y URL absoluta) sin disparar refresh ante 401', async () => {
    const refreshMock = vi.fn().mockResolvedValue('new-token')
    const logoutMock = vi.fn().mockResolvedValue(undefined)

    injectAuthCallbacks(() => 'active-token', refreshMock, logoutMock)
    setupAxiosInterceptors()

    for (const url of ['auth/logout?reason=manual', 'https://api.example.com/api/auth/logout?foo=1']) {
      const logoutError = new AxiosError(
        'Unauthorized logout',
        'ERR_BAD_REQUEST',
        undefined,
        undefined,
        {
          status: 401,
          statusText: 'Unauthorized',
          headers: {},
          config: { headers: new AxiosHeaders() } as InternalAxiosRequestConfig,
          data: { success: false, message: 'Unauthorized' },
        }
      )

      axiosPrivateInstance.defaults.adapter = async (config) => {
        logoutError.config = config
        throw logoutError
      }

      await expect(axiosPrivateInstance.post(url)).rejects.toBe(logoutError)
    }

    expect(refreshMock).not.toHaveBeenCalled()
    expect(logoutMock).not.toHaveBeenCalled()
  })
})
