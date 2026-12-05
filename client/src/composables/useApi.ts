import { axiosInstance, axiosPrivateInstance } from '../config/axios'
import type { AxiosInstance } from 'axios'

export let interceptorsInitialized = false
let isForcingLogout = false

export function resetInterceptors() {
  interceptorsInitialized = false
  isForcingLogout = false
}

function isLogoutUrl(url?: string): boolean {
  if (!url) return false
  const pathname = url.split(/[?#]/)[0] ?? ''
  return /(?:^|\/)auth\/logout\/?$/.test(pathname)
}

let getAccessTokenFn = () => ''
let refreshTokenFn = async () => ''
let logoutFn = async () => {}

export function injectAuthCallbacks(
  getAuthToken: () => string,
  refresh: () => Promise<string>,
  logout: () => Promise<void>
) {
  getAccessTokenFn = getAuthToken
  refreshTokenFn = refresh
  logoutFn = logout
}

export function setupAxiosInterceptors() {
  if (interceptorsInitialized) return
  interceptorsInitialized = true

  axiosPrivateInstance.interceptors.request.use(async (config) => {
    const token = getAccessTokenFn()
    const skipAuthHeader = isForcingLogout && isLogoutUrl(config.url)

    if (!skipAuthHeader && token && !config.headers['Authorization']) {
      config.headers['Authorization'] = `Bearer ${token}`
    }
    return config
  }, (error) => Promise.reject(error))

  axiosPrivateInstance.interceptors.response.use(
    (response) => response,
    async (error) => {
      const prevRequest = error?.config
      const shouldSkipRefresh = isForcingLogout || isLogoutUrl(prevRequest?.url)

      if (
        error?.response?.status === 401 &&
        prevRequest &&
        !prevRequest.sent &&
        !shouldSkipRefresh
      ) {
        prevRequest.sent = true
        try {
          const newAccessToken = await refreshTokenFn()
          prevRequest.headers['Authorization'] = `Bearer ${newAccessToken}`
          return axiosPrivateInstance(prevRequest)
        } catch (refreshError) {
          isForcingLogout = true
          try {
            await logoutFn()
          } finally {
            isForcingLogout = false
          }
          window.location.href = '/'
          return Promise.reject(refreshError)
        }
      }
      return Promise.reject(error)
    }
  )
}

export function useApiPrivate(): AxiosInstance {
  return axiosPrivateInstance
}

export function useApi() {
  return axiosInstance
}
