import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { portalApi } from '@/services/portal.service'
import {
  urlBase64ToUint8Array,
  isPushSupported,
  getNotificationPermission,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/services/push-notification.service'

vi.mock('workbox-precaching', () => ({
  cleanupOutdatedCaches: vi.fn(),
  createHandlerBoundToURL: vi.fn(() => vi.fn()),
  precacheAndRoute: vi.fn(),
}))

vi.mock('workbox-routing', () => ({
  NavigationRoute: vi.fn(),
  registerRoute: vi.fn(),
}))

vi.mock('workbox-strategies', () => ({
  NetworkOnly: vi.fn(),
}))

vi.mock('@/services/portal.service', () => ({
  portalApi: {
    get: vi.fn(),
    post: vi.fn(),
  },
  default: {},
}))

describe('push-notification.service.ts', () => {
  const originalNotification = globalThis.Notification
  const originalPushManager = globalThis.PushManager
  const originalServiceWorkerDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    'serviceWorker'
  )

  const mockSubscribe = vi.fn()
  const mockGetSubscription = vi.fn()
  const mockRegister = vi.fn()
  const mockGetRegistration = vi.fn()

  function setupBrowserPushMocks(permission: NotificationPermission = 'default') {
    const registration = {
      active: { state: 'activated' },
      pushManager: {
        getSubscription: mockGetSubscription,
        subscribe: mockSubscribe,
      },
    }

    mockRegister.mockResolvedValue(registration)
    mockGetRegistration.mockResolvedValue(registration)

    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        register: mockRegister,
        getRegistration: mockGetRegistration,
        ready: Promise.resolve(registration),
      },
    })

    const MockNotification = vi.fn() as unknown as typeof Notification & {
      permission: NotificationPermission
      requestPermission: ReturnType<typeof vi.fn>
    }
    Object.defineProperty(MockNotification, 'permission', {
      configurable: true,
      writable: true,
      value: permission,
    })
    MockNotification.requestPermission = vi.fn().mockImplementation(async () => {
      ;(MockNotification as unknown as { permission: NotificationPermission }).permission = 'granted'
      return 'granted'
    })

    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: MockNotification,
    })

    Object.defineProperty(globalThis, 'PushManager', {
      configurable: true,
      writable: true,
      value: function PushManager() {},
    })

    return { registration, MockNotification }
  }

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    if (originalServiceWorkerDescriptor) {
      Object.defineProperty(navigator, 'serviceWorker', originalServiceWorkerDescriptor)
    } else {
      delete (navigator as unknown as Record<string, unknown>).serviceWorker
    }
    Object.defineProperty(globalThis, 'Notification', {
      configurable: true,
      writable: true,
      value: originalNotification,
    })
    Object.defineProperty(globalThis, 'PushManager', {
      configurable: true,
      writable: true,
      value: originalPushManager,
    })
  })

  it('convierte correctamente una llave VAPID Base64URL (con - y _ y sin padding) a Uint8Array', () => {
    // 'SGVsbG8td29ybGRf' -> base64url sin padding '=' -> decodifica bytes válidos
    // Ejemplo conocido: bytes [0xfb, 0xff, 0xfe] en base64url es '-__-'
    const bytes = urlBase64ToUint8Array('-__-')
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(Array.from(bytes)).toEqual([0xfb, 0xff, 0xfe])

    // Ejemplo sin padding: 'AQAB' -> [1, 0, 1], 'AQI' -> [1, 2]
    const unpadded = urlBase64ToUint8Array('AQI')
    expect(Array.from(unpadded)).toEqual([1, 2])
  })

  it('detecta soporte y estado de permiso del navegador', () => {
    setupBrowserPushMocks('granted')
    expect(isPushSupported()).toBe(true)
    expect(getNotificationPermission()).toBe('granted')

    delete (globalThis as unknown as Record<string, unknown>).PushManager
    expect(isPushSupported()).toBe(false)
    expect(getNotificationPermission()).toBe('unsupported')
  })

  it('subscribeToPush registra sw.js, pide llave VAPID, suscribe en PushManager y envía DTO a /push/subscribe', async () => {
    const { MockNotification } = setupBrowserPushMocks('default')
    mockGetSubscription.mockResolvedValueOnce(null)

    const fakeSubscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/token-123',
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/token-123',
        keys: {
          p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ',
          auth: 'tBHItJI5svbpez7KI4CCXg',
        },
      }),
      unsubscribe: vi.fn().mockResolvedValue(true),
    }

    mockSubscribe.mockResolvedValueOnce(fakeSubscription)
    vi.mocked(portalApi.get).mockResolvedValueOnce({
      data: { success: true, data: { publicKey: 'AQI' } },
    })
    vi.mocked(portalApi.post).mockResolvedValueOnce({
      data: { success: true, message: 'Suscripción registrada' },
    })

    const dto = await subscribeToPush()

    expect(MockNotification.requestPermission).toHaveBeenCalledTimes(1)
    expect(mockRegister).toHaveBeenCalledWith('/sw.js', { scope: '/' })
    expect(portalApi.get).toHaveBeenCalledWith('/push/vapid-public-key')
    expect(mockSubscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    })
    expect(portalApi.post).toHaveBeenCalledWith('/push/subscribe', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/token-123',
      keys: {
        p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ',
        auth: 'tBHItJI5svbpez7KI4CCXg',
      },
    })
    expect(dto.endpoint).toBe('https://fcm.googleapis.com/fcm/send/token-123')
  })

  it('subscribeToPush lanza error y no llama al backend si el usuario deniega permiso', async () => {
    const { MockNotification } = setupBrowserPushMocks('default')
    MockNotification.requestPermission.mockImplementationOnce(async () => {
      ;(MockNotification as unknown as { permission: NotificationPermission }).permission = 'denied'
      return 'denied'
    })

    await expect(subscribeToPush()).rejects.toThrow(/permiso/i)
    expect(mockRegister).not.toHaveBeenCalled()
    expect(portalApi.get).not.toHaveBeenCalled()
    expect(portalApi.post).not.toHaveBeenCalled()
  })

  it('unsubscribeFromPush llama POST /push/unsubscribe ANTES de subscription.unsubscribe() local', async () => {
    setupBrowserPushMocks('granted')
    const callOrder: string[] = []

    const localUnsubscribe = vi.fn().mockImplementation(async () => {
      callOrder.push('local.unsubscribe')
      return true
    })

    mockGetSubscription.mockResolvedValueOnce({
      endpoint: 'https://fcm.googleapis.com/fcm/send/sub-abc',
      unsubscribe: localUnsubscribe,
    })

    vi.mocked(portalApi.post).mockImplementationOnce(async () => {
      callOrder.push('api.unsubscribe')
      return { data: { success: true, message: 'Suscripción eliminada' } }
    })

    await unsubscribeFromPush()

    expect(portalApi.post).toHaveBeenCalledWith('/push/unsubscribe', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/sub-abc',
    })
    expect(localUnsubscribe).toHaveBeenCalledTimes(1)
    expect(callOrder).toEqual(['api.unsubscribe', 'local.unsubscribe'])
  })

  it('unsubscribeFromPush({ silent: true }) ejecuta subscription.unsubscribe() local en finally y NO lanza si falla el backend (logout)', async () => {
    setupBrowserPushMocks('granted')
    const localUnsubscribe = vi.fn().mockResolvedValue(true)

    mockGetSubscription.mockResolvedValueOnce({
      endpoint: 'https://fcm.googleapis.com/fcm/send/sub-fail',
      unsubscribe: localUnsubscribe,
    })

    vi.mocked(portalApi.post).mockRejectedValueOnce(new Error('Network Error'))

    await expect(unsubscribeFromPush({ silent: true })).resolves.toBeUndefined()
    expect(portalApi.post).toHaveBeenCalledWith('/push/unsubscribe', {
      endpoint: 'https://fcm.googleapis.com/fcm/send/sub-fail',
    })
    expect(localUnsubscribe).toHaveBeenCalledTimes(1)
  })

  it('unsubscribeFromPush() sin silent ejecuta subscription.unsubscribe() en finally pero propaga error de backend', async () => {
    setupBrowserPushMocks('granted')
    const localUnsubscribe = vi.fn().mockResolvedValue(true)

    mockGetSubscription.mockResolvedValueOnce({
      endpoint: 'https://fcm.googleapis.com/fcm/send/sub-fail-loud',
      unsubscribe: localUnsubscribe,
    })

    vi.mocked(portalApi.post).mockRejectedValueOnce(new Error('Backend 500'))

    await expect(unsubscribeFromPush()).rejects.toThrow('Backend 500')
    expect(localUnsubscribe).toHaveBeenCalledTimes(1)
  })

  it('sw.ts sanitiza URLs en notificationclick bloqueando orígenes externos, esquemas inseguros y rutas fuera de /portal/', async () => {
    const { resolveSafeNotificationUrl } = await import('@/sw')
    const origin = 'https://zuri.hospital.cl'

    expect(resolveSafeNotificationUrl('/portal/offers', origin)).toBe('/portal/offers')
    expect(resolveSafeNotificationUrl('/portal/shifts?month=5', origin)).toBe('/portal/shifts?month=5')
    expect(resolveSafeNotificationUrl('https://evil.example/portal/home', origin)).toBe('/portal/home')
    expect(resolveSafeNotificationUrl('//evil.example/portal/home', origin)).toBe('/portal/home')
    expect(resolveSafeNotificationUrl('javascript:alert(1)', origin)).toBe('/portal/home')
    expect(resolveSafeNotificationUrl('/app/dashboard', origin)).toBe('/portal/home')
    expect(resolveSafeNotificationUrl('http://[::1', origin)).toBe('/portal/home')
    expect(resolveSafeNotificationUrl(undefined, origin)).toBe('/portal/home')
  })
})
