import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from 'workbox-precaching'
import { NavigationRoute, registerRoute } from 'workbox-routing'
import { NetworkOnly } from 'workbox-strategies'
import type { WebPushPayload } from '@/types/web-push.types'

interface SwExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void
}

interface SwPushMessageData {
  json(): unknown
  text(): string
}

interface SwPushEvent extends SwExtendableEvent {
  data: SwPushMessageData | null
}

interface SwNotificationEvent extends SwExtendableEvent {
  notification: Notification
}

interface SwWindowClient {
  url: string
  focus(): Promise<SwWindowClient>
  navigate?(url: string): Promise<SwWindowClient | null>
}

interface SwClients {
  matchAll(options?: { type?: 'window' | 'worker' | 'sharedworker' | 'all'; includeUncontrolled?: boolean }): Promise<SwWindowClient[]>
  openWindow(url: string): Promise<SwWindowClient | null>
  claim(): Promise<void>
}

interface SwGlobalScope {
  __WB_MANIFEST: Array<PrecacheEntry | string>
  location: Location
  registration: ServiceWorkerRegistration
  clients: SwClients
  skipWaiting(): Promise<void>
  addEventListener(type: 'install' | 'activate', listener: (event: SwExtendableEvent) => void): void
  addEventListener(type: 'push', listener: (event: SwPushEvent) => void): void
  addEventListener(type: 'notificationclick', listener: (event: SwNotificationEvent) => void): void
}

declare const self: SwGlobalScope

const DEFAULT_PORTAL_URL = '/portal/home'
const DEFAULT_ICON = '/zuri-icon-v2.png'
const navigateFallbackDenylist: RegExp[] = [/^\/api\//, /^\/socket\.io\//]

export function resolveSafeNotificationUrl(rawUrl: unknown, origin: string): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return DEFAULT_PORTAL_URL
  }
  try {
    const parsed = new URL(rawUrl, origin)
    if (parsed.origin !== origin || !parsed.pathname.startsWith('/portal/')) {
      return DEFAULT_PORTAL_URL
    }
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return DEFAULT_PORTAL_URL
  }
}

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

// Nunca cachear endpoints de API ni handshakes de Socket.IO
registerRoute(
  ({ url }) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/'),
  new NetworkOnly()
)

registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: navigateFallbackDenylist,
  })
)

self.addEventListener('install', () => {
  void self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  let title = 'ZuriApp'
  let body = 'Tienes una nueva notificación en tu portal.'
  let icon = DEFAULT_ICON
  let badge = DEFAULT_ICON
  let tag: string | undefined
  let targetUrl = DEFAULT_PORTAL_URL
  let type = 'shift_reminder'

  if (event.data) {
    try {
      const parsed = event.data.json() as Partial<WebPushPayload>
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.title === 'string' && parsed.title.trim()) {
          title = parsed.title.trim()
        }
        if (typeof parsed.body === 'string' && parsed.body.trim()) {
          body = parsed.body.trim()
        }
        if (typeof parsed.icon === 'string' && parsed.icon.startsWith('/')) {
          icon = parsed.icon
        }
        if (typeof parsed.badge === 'string' && parsed.badge.startsWith('/')) {
          badge = parsed.badge
        }
        if (typeof parsed.tag === 'string' && parsed.tag.trim()) {
          tag = parsed.tag.trim()
        }
        targetUrl = resolveSafeNotificationUrl(parsed.data?.url, self.location.origin)
        if (typeof parsed.data?.type === 'string') {
          type = parsed.data.type
        }
      }
    } catch {
      const plainText = event.data.text()
      if (plainText && plainText.trim()) {
        body = plainText.trim()
      }
    }
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon,
      badge,
      tag,
      data: {
        url: targetUrl,
        type,
      },
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()

  event.waitUntil(
    (async () => {
      const data = event.notification.data as { url?: unknown } | null | undefined
      const safePath = resolveSafeNotificationUrl(data?.url, self.location.origin)
      const targetUrl = new URL(safePath, self.location.origin).href

      const windowClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })

      for (const client of windowClients) {
        if (client.url.startsWith(self.location.origin)) {
          await client.focus()
          if (typeof client.navigate === 'function') {
            await client.navigate(targetUrl)
          }
          return
        }
      }

      await self.clients.openWindow(targetUrl)
    })()
  )
})
