import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { usePushNotificationStore } from '@/stores/push-notification.store'
import { usePortalStore } from '@/stores/portal.store'
import * as pushService from '@/services/push-notification.service'
import portalService from '@/services/portal.service'
import socket from '@/plugins/socket'
import ProfileDrawer from '@/components/portal/ProfileDrawer.vue'
import type { PwaUserProfile } from '@/types/portal.types'

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: vi.fn() }),
}))

vi.mock('@/services/push-notification.service', () => ({
  isPushSupported: vi.fn(),
  getNotificationPermission: vi.fn(),
  getExistingSubscription: vi.fn(),
  subscribeToPush: vi.fn(),
  unsubscribeFromPush: vi.fn(),
}))

vi.mock('@/services/portal.service', () => ({
  portalApi: {
    get: vi.fn(),
    post: vi.fn(),
  },
  default: {
    requestOtp: vi.fn(),
    verifyOtp: vi.fn(),
    getMe: vi.fn(),
    logout: vi.fn(),
    getHome: vi.fn(),
    getShifts: vi.fn(),
    confirmShift: vi.fn(),
    reportUnavailable: vi.fn(),
    downloadAdvancePdf: vi.fn(),
    downloadCartolaPdf: vi.fn(),
    downloadReplacementVoucherPdf: vi.fn(),
    updatePreferences: vi.fn(),
    getOpenOffers: vi.fn(),
    getMyApplications: vi.fn(),
    applyToOffer: vi.fn(),
    withdrawApplication: vi.fn(),
  },
}))

vi.mock('@/plugins/socket', () => ({
  default: {
    connected: false,
    auth: {},
    connect: vi.fn(),
    disconnect: vi.fn(),
    emit: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
  },
}))

const mockUser: PwaUserProfile = {
  id: 'staff-1',
  rut: '12.345.678-9',
  firstName: 'María',
  lastName: 'González',
  fullName: 'María González',
  phone: '+56912345678',
  email: 'maria@hospital.cl',
  contractType: 'HONORARIO',
  positionName: 'Enfermera',
  estamento: 'PROFESIONAL',
  notificationPreferences: {
    shiftReminders: true,
    shiftChanges: false,
    openCallsEnabled: true,
    preferredServices: [],
    quietHours: { enabled: true, start: '22:00', end: '07:00' },
  },
}

describe('push-notification.store.ts + integración portal.store / ProfileDrawer', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(pushService.isPushSupported).mockReturnValue(true)
    vi.mocked(pushService.getNotificationPermission).mockReturnValue('default')
    vi.mocked(pushService.getExistingSubscription).mockResolvedValue(null)
  })

  it('maneja estado no soportado (Empty/Unsupported) en init()', async () => {
    vi.mocked(pushService.isPushSupported).mockReturnValue(false)
    vi.mocked(pushService.getNotificationPermission).mockReturnValue('unsupported')

    const store = usePushNotificationStore()
    await store.init()

    expect(store.isSupported).toBe(false)
    expect(store.permission).toBe('unsupported')
    expect(store.isSubscribed).toBe(false)
    expect(store.isLoading).toBe(false)
    expect(store.error).toBeNull()
  })

  it('transiciona Loading → Success al suscribirse con permiso granted', async () => {
    let resolveSub!: (value: { endpoint: string; keys: { p256dh: string; auth: string } }) => void
    vi.mocked(pushService.subscribeToPush).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSub = resolve
        })
    )
    vi.mocked(pushService.getNotificationPermission)
      .mockReturnValueOnce('default')
      .mockReturnValue('granted')

    const store = usePushNotificationStore()
    await store.init()
    expect(store.permission).toBe('default')
    expect(store.isSubscribed).toBe(false)

    const promise = store.subscribe()
    expect(store.isLoading).toBe(true)

    resolveSub({
      endpoint: 'https://fcm.googleapis.com/fcm/send/ok',
      keys: { p256dh: 'p256', auth: 'auth' },
    })

    const result = await promise
    expect(result).toBe(true)
    expect(store.isLoading).toBe(false)
    expect(store.isSubscribed).toBe(true)
    expect(store.permission).toBe('granted')
    expect(store.error).toBeNull()
  })

  it('transiciona a Error cuando el permiso es denied', async () => {
    vi.mocked(pushService.subscribeToPush).mockRejectedValueOnce(
      new Error('Permiso de notificaciones denegado')
    )
    vi.mocked(pushService.getNotificationPermission)
      .mockReturnValueOnce('default')
      .mockReturnValue('denied')

    const store = usePushNotificationStore()
    await store.init()

    const result = await store.subscribe()
    expect(result).toBe(false)
    expect(store.isLoading).toBe(false)
    expect(store.isSubscribed).toBe(false)
    expect(store.permission).toBe('denied')
    expect(store.error).toBeTruthy()
  })

  it('portalStore.logout() llama push unsubscribe ANTES de portalService.logout() y limpia socket portal:notification', async () => {
    const callOrder: string[] = []
    vi.mocked(pushService.unsubscribeFromPush).mockImplementationOnce(async (opts) => {
      expect(opts).toEqual({ silent: true })
      callOrder.push('push.unsubscribe')
    })
    vi.mocked(portalService.logout).mockImplementationOnce(async () => {
      callOrder.push('portal.logout')
      return { success: true, message: 'Sesión cerrada' }
    })

    const portalStore = usePortalStore()
    const pushStore = usePushNotificationStore()
    portalStore.user = mockUser
    portalStore.isAuthenticated = true
    pushStore.isSubscribed = true

    portalStore.setupSocketListeners()
    await portalStore.logout()

    expect(callOrder).toEqual(['push.unsubscribe', 'portal.logout'])
    expect(pushStore.isSubscribed).toBe(false)
    expect(socket.off).toHaveBeenCalledWith('portal:notification')
    expect(portalStore.user).toBeNull()
    expect(portalStore.isAuthenticated).toBe(false)
  })

  it('portalStore.verifyOtp() re-vincula suscripción push si el permiso ya está granted', async () => {
    vi.mocked(pushService.isPushSupported).mockReturnValue(true)
    vi.mocked(pushService.getNotificationPermission).mockReturnValue('granted')
    vi.mocked(pushService.subscribeToPush).mockResolvedValueOnce({
      endpoint: 'https://fcm.googleapis.com/fcm/send/rebind',
      keys: { p256dh: 'k1', auth: 'k2' },
    })
    vi.mocked(portalService.verifyOtp).mockResolvedValueOnce({
      success: true,
      user: mockUser,
    })

    const portalStore = usePortalStore()
    const pushStore = usePushNotificationStore()

    await portalStore.verifyOtp('12.345.678-9', '123456')

    expect(pushService.subscribeToPush).toHaveBeenCalledTimes(1)
    expect(pushStore.isSubscribed).toBe(true)
  })

  it('evento Socket.io portal:notification inserta shift_cancelled en bandeja in-app incluso con shiftChanges: false', () => {
    const handlers: Record<string, (payload: unknown) => void> = {}
    vi.mocked(socket.on).mockImplementation((event: string, cb: (...args: unknown[]) => void) => {
      handlers[event] = cb
      return socket as unknown as ReturnType<typeof socket.on>
    })

    const portalStore = usePortalStore()
    portalStore.user = {
      ...mockUser,
      notificationPreferences: {
        ...mockUser.notificationPreferences!,
        shiftChanges: false,
      },
    }

    portalStore.setupSocketListeners()
    expect(socket.on).toHaveBeenCalledWith('portal:notification', expect.any(Function))

    handlers['portal:notification']({
      id: 'notif-cancel-1',
      type: 'shift_cancelled',
      title: 'Cambio en tu turno asignado',
      message: 'Tu turno del 20/12 en Urgencias fue modificado.',
      date: '2026-12-19T12:00:00.000Z',
    })

    const inserted = portalStore.notifications.find((n) => n.id === 'notif-cancel-1')
    expect(inserted).toBeDefined()
    expect(inserted?.type).toBe('shift_cancelled')
    expect(inserted?.acknowledged).toBe(false)
    expect(inserted?.message).toContain('Urgencias')
  })

  it('ProfileDrawer expone switches de push nativo y preferencias (shiftChanges, shiftReminders, openCallsEnabled)', async () => {
    const portalStore = usePortalStore()
    portalStore.user = mockUser
    const updateSpy = vi.spyOn(portalStore, 'updatePreferences').mockResolvedValue()

    const wrapper = mount(ProfileDrawer, {
      props: { modelValue: true },
    })

    const shiftChangesSwitch = wrapper.find<HTMLInputElement>('[data-test="shift-changes-switch"]')
    const shiftRemindersSwitch = wrapper.find<HTMLInputElement>('[data-test="shift-reminders-switch"]')
    const openCallsSwitch = wrapper.find<HTMLInputElement>('[data-test="open-calls-switch"]')
    const pushSwitch = wrapper.find<HTMLInputElement>('[data-test="push-notifications-switch"]')

    expect(shiftChangesSwitch.exists()).toBe(true)
    expect(shiftRemindersSwitch.exists()).toBe(true)
    expect(openCallsSwitch.exists()).toBe(true)
    expect(pushSwitch.exists()).toBe(true)

    expect(shiftChangesSwitch.element.checked).toBe(false)
    await shiftChangesSwitch.setValue(true)
    expect(updateSpy).toHaveBeenCalledWith({ shiftChanges: true })

    await shiftRemindersSwitch.setValue(false)
    expect(updateSpy).toHaveBeenCalledWith({ shiftReminders: false })

    await openCallsSwitch.setValue(false)
    expect(updateSpy).toHaveBeenCalledWith({ openCallsEnabled: false })
  })

  it('ProfileDrawer refleja los 4 estados async de Web Push (Loading, Empty, Error, Success)', async () => {
    const portalStore = usePortalStore()
    const pushStore = usePushNotificationStore()
    portalStore.user = mockUser
    vi.spyOn(pushStore, 'init').mockResolvedValue()

    const wrapper = mount(ProfileDrawer, {
      props: { modelValue: true },
    })

    // Empty (soportado, no suscrito)
    pushStore.isSupported = true
    pushStore.permission = 'default'
    pushStore.isSubscribed = false
    pushStore.isLoading = false
    pushStore.error = null
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="push-status-empty"]').exists()).toBe(true)

    // Loading
    pushStore.isLoading = true
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="push-status-loading"]').exists()).toBe(true)

    // Error
    pushStore.isLoading = false
    pushStore.error = 'No se pudo activar las notificaciones'
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="push-status-error"]').text()).toContain(
      'No se pudo activar las notificaciones'
    )

    // Success
    pushStore.error = null
    pushStore.permission = 'granted'
    pushStore.isSubscribed = true
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="push-status-success"]').exists()).toBe(true)
  })
})
