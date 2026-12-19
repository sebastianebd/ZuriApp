import { portalApi } from '@/services/portal.service'
import type { PushPermissionState, PushSubscriptionDTO } from '@/types/web-push.types'

const SW_PATH = '/sw.js'

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
}

export function getNotificationPermission(): PushPermissionState {
  if (!isPushSupported()) {
    return 'unsupported'
  }
  return Notification.permission
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const buffer = new ArrayBuffer(rawData.length)
  const outputArray = new Uint8Array(buffer)
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('Service Worker no soportado en este navegador')
  }
  const registration = await navigator.serviceWorker.register(SW_PATH, { scope: '/' })
  if (registration.active) {
    return registration
  }
  return navigator.serviceWorker.ready
}

export async function getVapidPublicKey(): Promise<string> {
  const response = await portalApi.get<{
    success: boolean
    data?: { publicKey?: string }
  }>('/push/vapid-public-key')
  const publicKey = response.data?.data?.publicKey
  if (!publicKey) {
    throw new Error('Llave pública VAPID no disponible')
  }
  return publicKey
}

export async function getExistingSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) {
    return null
  }
  const registration = await navigator.serviceWorker.getRegistration()
  if (!registration?.pushManager) {
    return null
  }
  return registration.pushManager.getSubscription()
}

function serializeSubscription(subscription: PushSubscription): PushSubscriptionDTO {
  const json = subscription.toJSON()
  const endpoint = json.endpoint || subscription.endpoint
  const p256dh = json.keys?.p256dh
  const auth = json.keys?.auth

  if (!endpoint || !p256dh || !auth) {
    throw new Error('Suscripción push inválida o incompleta')
  }

  return {
    endpoint,
    keys: {
      p256dh,
      auth,
    },
  }
}

export async function subscribeToPush(): Promise<PushSubscriptionDTO> {
  if (!isPushSupported()) {
    throw new Error('Este navegador no soporta notificaciones push')
  }

  let permission = Notification.permission
  if (permission === 'default') {
    permission = await Notification.requestPermission()
  }

  if (permission !== 'granted') {
    throw new Error('Permiso de notificaciones denegado')
  }

  const registration = await registerServiceWorker()
  let subscription = await registration.pushManager.getSubscription()

  if (!subscription) {
    const publicKey = await getVapidPublicKey()
    const applicationServerKey = urlBase64ToUint8Array(publicKey)
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    })
  }

  const dto = serializeSubscription(subscription)
  await portalApi.post<{ success: boolean; message?: string }>('/push/subscribe', dto)
  return dto
}

export async function unsubscribeFromPush(options: { silent?: boolean } = {}): Promise<void> {
  if (!isPushSupported()) {
    return
  }

  let subscription: PushSubscription | null = null
  try {
    subscription = await getExistingSubscription()
  } catch (err) {
    if (!options.silent) {
      throw err
    }
    return
  }

  if (!subscription) {
    return
  }

  let backendError: unknown = null
  try {
    await portalApi.post<{ success: boolean; message?: string }>('/push/unsubscribe', {
      endpoint: subscription.endpoint,
    })
  } catch (err) {
    backendError = err
  } finally {
    try {
      await subscription.unsubscribe()
    } catch (localErr) {
      if (!backendError) {
        backendError = localErr
      }
    }
  }

  if (backendError && !options.silent) {
    throw backendError
  }
}
