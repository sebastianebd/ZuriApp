import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  isPushSupported,
  getNotificationPermission,
  getExistingSubscription,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/services/push-notification.service'
import type { PushPermissionState } from '@/types/web-push.types'

export const usePushNotificationStore = defineStore('pushNotification', () => {
  const permission = ref<PushPermissionState>('default')
  const isSubscribed = ref(false)
  const isSupported = ref(false)
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  async function init(): Promise<void> {
    isSupported.value = isPushSupported()
    permission.value = getNotificationPermission()
    error.value = null

    if (!isSupported.value) {
      isSubscribed.value = false
      return
    }

    isLoading.value = true
    try {
      const existing = await getExistingSubscription()
      isSubscribed.value = !!existing && permission.value === 'granted'
    } catch {
      isSubscribed.value = false
    } finally {
      isLoading.value = false
    }
  }

  async function subscribe(): Promise<boolean> {
    isSupported.value = isPushSupported()
    if (!isSupported.value) {
      permission.value = 'unsupported'
      isSubscribed.value = false
      error.value = 'Este navegador no soporta notificaciones push nativas.'
      return false
    }

    isLoading.value = true
    error.value = null
    try {
      await subscribeToPush()
      permission.value = getNotificationPermission()
      isSubscribed.value = true
      return true
    } catch (err) {
      permission.value = getNotificationPermission()
      isSubscribed.value = false
      if (permission.value === 'denied') {
        error.value =
          'Permiso bloqueado en el navegador. Habilítalo en la configuración del sitio para recibir avisos.'
      } else {
        error.value =
          err instanceof Error
            ? err.message
            : 'No se pudo activar las notificaciones en este dispositivo.'
      }
      return false
    } finally {
      isLoading.value = false
    }
  }

  async function unsubscribe(options: { silent?: boolean } = {}): Promise<boolean> {
    isLoading.value = true
    error.value = null
    try {
      await unsubscribeFromPush(options)
      isSubscribed.value = false
      return true
    } catch (err) {
      isSubscribed.value = false
      if (!options.silent) {
        error.value =
          err instanceof Error
            ? err.message
            : 'No se pudo desactivar las notificaciones en el servidor.'
      }
      return false
    } finally {
      isLoading.value = false
    }
  }

  async function syncOnLogin(): Promise<void> {
    isSupported.value = isPushSupported()
    permission.value = getNotificationPermission()
    if (!isSupported.value || permission.value !== 'granted') {
      return
    }
    try {
      await subscribeToPush()
      isSubscribed.value = true
      error.value = null
    } catch {
      // No bloquear el login si el Push Service no está disponible
    }
  }

  async function resetForLogout(): Promise<void> {
    try {
      await unsubscribeFromPush({ silent: true })
    } finally {
      isSubscribed.value = false
      error.value = null
    }
  }

  return {
    permission,
    isSubscribed,
    isSupported,
    isLoading,
    error,
    init,
    subscribe,
    unsubscribe,
    syncOnLogin,
    resetForLogout,
  }
})
