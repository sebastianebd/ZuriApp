import { describe, it, expect, vi, beforeEach } from 'vitest'
import router from './index'

const mockAuthState = {
  isAuthenticated: true,
}

const mockPortalState = {
  isAuthenticated: false,
  isHonorario: false,
  fetchMe: vi.fn<() => Promise<unknown>>(),
}

// Mock useAuthStore so beforeEach guard doesn't block authentication
vi.mock('@/stores/auth.store', () => ({
  useAuthStore: () => mockAuthState,
}))

vi.mock('@/stores/portal.store', () => ({
  usePortalStore: () => mockPortalState,
}))

describe('Router (Épica 5: Redirecciones y Rutas Canónicas)', () => {
  beforeEach(async () => {
    mockAuthState.isAuthenticated = true
    mockPortalState.isAuthenticated = false
    mockPortalState.isHonorario = false
    mockPortalState.fetchMe.mockReset()
    await router.push('/')
  })

  it('redirects /operaciones/calendario-reemplazos to /app/operaciones/reemplazos?view=calendar', async () => {
    await router.push('/app/operaciones/calendario-reemplazos')
    expect(router.currentRoute.value.name).toBe('operaciones-reemplazos')
    expect(router.currentRoute.value.query.view).toBe('calendar')
  }, 30000)

  it('redirects /historial/reemplazos to /app/operaciones/reemplazos?status=completed', async () => {
    await router.push('/app/historial/reemplazos')
    expect(router.currentRoute.value.name).toBe('operaciones-reemplazos')
    expect(router.currentRoute.value.query.status).toBe('completed')
  }, 30000)

  it('redirects /historial/turnos to /app/operaciones/turnos', async () => {
    await router.push('/app/historial/turnos')
    expect(router.currentRoute.value.name).toBe('operaciones-turnos')
  })

  it('redirects /historial/excepciones to /app/operaciones/turnos?tab=excepciones', async () => {
    await router.push('/app/historial/excepciones')
    expect(router.currentRoute.value.name).toBe('operaciones-turnos')
    expect(router.currentRoute.value.query.tab).toBe('excepciones')
  })

  it('redirects /personal/cargos to /app/configuracion?tab=roles', async () => {
    await router.push('/app/personal/cargos')
    expect(router.currentRoute.value.name).toBe('configuracion')
    expect(router.currentRoute.value.query.tab).toBe('roles')
  })

  it('redirects /configuracion/servicios to /app/configuracion?tab=servicios', async () => {
    await router.push('/app/configuracion/servicios')
    expect(router.currentRoute.value.name).toBe('configuracion')
    expect(router.currentRoute.value.query.tab).toBe('servicios')
  })

  it('redirects /configuracion/tipos-turno to /app/configuracion?tab=tipos-turno', async () => {
    await router.push('/app/configuracion/tipos-turno')
    expect(router.currentRoute.value.name).toBe('configuracion')
    expect(router.currentRoute.value.query.tab).toBe('tipos-turno')
  })
})

describe('Router PWA Guards (beforeEach sin bypass)', () => {
  beforeEach(async () => {
    mockAuthState.isAuthenticated = false
    mockPortalState.isAuthenticated = false
    mockPortalState.isHonorario = false
    mockPortalState.fetchMe.mockReset()
    mockPortalState.fetchMe.mockResolvedValue(null)
    await router.push('/mi-calendario')
  })

  it('redirige a portal-login si el funcionario PWA no está autenticado y fetchMe retorna null', async () => {
    await router.push('/portal/home')
    expect(mockPortalState.fetchMe).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('portal-login')
  })

  it('bloquea y redirige a portal-home cuando un funcionario PLANTA autenticado navega internamente de /portal/home a /portal/offers', async () => {
    mockPortalState.isAuthenticated = true
    mockPortalState.isHonorario = false

    await router.push('/portal/home')
    expect(router.currentRoute.value.name).toBe('portal-home')

    await router.push('/portal/offers')
    expect(router.currentRoute.value.name).toBe('portal-home')
  })

  it('permite a un funcionario HONORARIO autenticado navegar de /portal/home a /portal/offers', async () => {
    mockPortalState.isAuthenticated = true
    mockPortalState.isHonorario = true

    await router.push('/portal/home')
    expect(router.currentRoute.value.name).toBe('portal-home')

    await router.push('/portal/offers')
    expect(router.currentRoute.value.name).toBe('portal-offers')
  })

  it('redirige a portal-home cuando un funcionario PWA autenticado navega a /portal/login (requiresGuestPwa)', async () => {
    mockPortalState.isAuthenticated = true
    mockPortalState.isHonorario = false

    await router.push('/portal/login')
    expect(router.currentRoute.value.name).toBe('portal-home')
  })
})
