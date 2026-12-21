import { test, expect, type APIRequestContext } from '@playwright/test'
import { getE2ECredentials } from './helpers/auth'
import { clearPwaRateLimit, getPwaOtp, normalizeCleanRut } from './helpers/redis'

const FORBIDDEN_PWA_KEYS = new Set([
  'id_saliente',
  'rut_saliente',
  'nombre_saliente',
  'apellido_saliente',
  'motivo'
])

function isPwaOfferUrl(url: string): boolean {
  if (!url.includes('/api/replacement-offers')) return false
  return (
    url.includes('/api/replacement-offers/open') ||
    url.includes('/api/replacement-offers/my-applications') ||
    /\/api\/replacement-offers\/[^/]+\/(apply|withdraw)/.test(url)
  )
}

function findForbiddenKeys(payload: unknown, path = '$'): string[] {
  const violations: string[] = []
  if (payload === null || typeof payload !== 'object') return violations

  if (Array.isArray(payload)) {
    payload.forEach((item, index) => {
      violations.push(...findForbiddenKeys(item, `${path}[${index}]`))
    })
    return violations
  }

  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    const currentPath = `${path}.${key}`
    if (FORBIDDEN_PWA_KEYS.has(key)) {
      violations.push(currentPath)
    }
    violations.push(...findForbiddenKeys(value, currentPath))
  }
  return violations
}

function computeChileanRutDv(body: number): string {
  let sum = 0
  let multiplier = 2
  let remaining = body
  while (remaining > 0) {
    sum += (remaining % 10) * multiplier
    remaining = Math.floor(remaining / 10)
    multiplier = multiplier === 7 ? 2 : multiplier + 1
  }
  const mod = 11 - (sum % 11)
  if (mod === 11) return '0'
  if (mod === 10) return 'K'
  return String(mod)
}

function generateValidHonorarioRut(): string {
  const body = 20000000 + Math.floor(Math.random() * 4999999)
  return `${body}-${computeChileanRutDv(body)}`
}

interface StaffItem {
  _id?: string
  rut?: string
  contractType?: string
  isActive?: boolean
  isDeleted?: boolean
  phone?: string
}

interface RoleItem {
  _id?: string
  level?: number
  name?: string
}

interface PositionItem {
  _id?: string
  name?: string
}

async function ensureActiveHonorarioStaff(request: APIRequestContext): Promise<string> {
  const { rut, password } = getE2ECredentials()

  const loginRes = await request.post('/api/auth/login', {
    data: { rut, password }
  })
  expect(loginRes.status(), 'Desktop API login failed in portal-pwa beforeAll').toBe(200)
  const loginBody = (await loginRes.json()) as { access_token?: string; accessToken?: string }
  const token = loginBody.access_token ?? loginBody.accessToken
  expect(token, 'Missing access_token from desktop login').toBeTruthy()

  const authHeaders = { Authorization: `Bearer ${token}` }

  // Reuse an existing active HONORARIO staff with a phone number if present
  const staffListRes = await request.get('/api/staff?limit=100&isActive=true', {
    headers: authHeaders
  })
  expect(staffListRes.status()).toBe(200)
  const staffPayload = (await staffListRes.json()) as {
    data?: StaffItem[]
    staff?: StaffItem[]
  }
  const staffItems = Array.isArray(staffPayload.data)
    ? staffPayload.data
    : Array.isArray(staffPayload.staff)
      ? staffPayload.staff
      : []

  const existingHonorario = staffItems.find(
    (s) =>
      s.contractType === 'HONORARIO' &&
      s.isActive !== false &&
      s.isDeleted !== true &&
      typeof s.rut === 'string' &&
      s.rut.length > 0 &&
      typeof s.phone === 'string' &&
      s.phone.length >= 8
  )

  if (existingHonorario?.rut) {
    return normalizeCleanRut(existingHonorario.rut)
  }

  // Otherwise create a dedicated active HONORARIO staff member
  const rolesRes = await request.get('/api/roles', { headers: authHeaders })
  expect(rolesRes.status()).toBe(200)
  const rolesPayload = (await rolesRes.json()) as RoleItem[] | { data?: RoleItem[]; roles?: RoleItem[] }
  const roles = Array.isArray(rolesPayload)
    ? rolesPayload
    : Array.isArray(rolesPayload.data)
      ? rolesPayload.data
      : Array.isArray(rolesPayload.roles)
        ? rolesPayload.roles
        : []
  expect(roles.length, 'No roles found to create HONORARIO E2E staff').toBeGreaterThan(0)
  const lowestRole = [...roles].sort((a, b) => (a.level ?? 999) - (b.level ?? 999))[0]
  expect(lowestRole?._id).toBeTruthy()

  const positionsRes = await request.get('/api/positions', { headers: authHeaders })
  expect(positionsRes.status()).toBe(200)
  const positionsPayload = (await positionsRes.json()) as
    | PositionItem[]
    | { data?: PositionItem[]; positions?: PositionItem[] }
  const positions = Array.isArray(positionsPayload)
    ? positionsPayload
    : Array.isArray(positionsPayload.data)
      ? positionsPayload.data
      : Array.isArray(positionsPayload.positions)
        ? positionsPayload.positions
        : []
  const positionId = positions[0]?._id

  const newRut = generateValidHonorarioRut()
  const uniqueSuffix = Date.now()
  const createRes = await request.post('/api/staff', {
    headers: authHeaders,
    data: {
      rut: newRut,
      firstName: 'Honorario',
      lastName: 'E2E',
      email: `honorario.e2e.${uniqueSuffix}@zuriapp.local`,
      birthDate: '1992-05-10',
      address: 'Av. E2E Test 123',
      city: 'Santiago',
      contractType: 'HONORARIO',
      phone: '+56912345678',
      roleId: lowestRole._id,
      ...(positionId ? { positionId } : {}),
      isActive: true
    }
  })

  expect(
    createRes.status(),
    `Failed to create HONORARIO E2E staff (${createRes.status()}): ${await createRes.text()}`
  ).toBe(201)

  return normalizeCleanRut(newRut)
}

test.describe('Portal PWA — Guard, OTP real y Privacidad', () => {
  test('redirects unauthenticated visitor from /portal/home to /portal/login', async ({
    page,
    context
  }) => {
    await context.clearCookies()
    await page.goto('/portal/home')
    await page.waitForURL(/\/portal\/login/, { timeout: 15000 })
    await expect(page.locator('[data-test="rut-input"]')).toBeVisible()
  })

  test.describe('Authenticated HONORARIO flow', () => {
    let honorarioRut = ''

    test.beforeAll(async ({ request }) => {
      honorarioRut = await ensureActiveHonorarioStaff(request)
      await clearPwaRateLimit(honorarioRut)
    })

    test('completes real OTP login via Redis, visits home/shifts/offers and enforces PWA privacy', async ({
      page,
      context
    }) => {
      await context.clearCookies()
      await clearPwaRateLimit(honorarioRut)

      const privacyViolations: string[] = []
      const serverErrors: string[] = []
      const pendingJsonChecks: Promise<void>[] = []

      page.on('response', (resp) => {
        const url = resp.url()
        if (resp.status() >= 500) {
          serverErrors.push(`${resp.status()} ${url}`)
        }
        const contentType = resp.headers()['content-type'] || ''
        if (
          contentType.includes('application/json') &&
          (url.includes('/api/pwa/') || isPwaOfferUrl(url))
        ) {
          const checkPromise = resp
            .json()
            .then((body) => {
              const found = findForbiddenKeys(body)
              if (found.length > 0) {
                privacyViolations.push(`${url} -> ${found.join(', ')}`)
              }
            })
            .catch(() => {
              // Ignore non-parseable/empty bodies
            })
          pendingJsonChecks.push(checkPromise)
        }
      })

      await page.goto('/portal/login')
      await expect(page.locator('[data-test="rut-input"]')).toBeVisible()

      await page.fill('[data-test="rut-input"]', honorarioRut)
      const requestOtpPromise = page.waitForResponse((resp) =>
        resp.url().includes('/api/pwa/auth/request-otp')
      )
      await page.click('[data-test="request-otp-btn"]')
      const requestOtpRes = await requestOtpPromise
      expect(requestOtpRes.status()).toBe(200)

      await expect(page.locator('[data-test="otp-step"]')).toBeVisible({ timeout: 10000 })

      const realOtp = await getPwaOtp(honorarioRut)
      await page.fill('[data-test="otp-input"]', realOtp)

      const verifyOtpPromise = page.waitForResponse((resp) =>
        resp.url().includes('/api/pwa/auth/verify-otp')
      )
      await page.click('[data-test="verify-otp-btn"]')
      const verifyOtpRes = await verifyOtpPromise
      expect(verifyOtpRes.status()).toBe(200)

      await page.waitForURL(/\/portal\/home/, { timeout: 15000 })
      await expect(page.locator('[data-test="portal-user-greeting"]')).toBeVisible({
        timeout: 10000
      })

      await page.goto('/portal/shifts')
      await page.waitForLoadState('networkidle')
      await expect(
        page.locator('[data-test="calendar-section"], [data-test="contracts-section"]').first()
      ).toBeVisible({ timeout: 15000 })

      await page.goto('/portal/offers')
      await page.waitForLoadState('networkidle')
      await expect(page.getByRole('heading', { name: 'Bolsa de Reemplazos' })).toBeVisible({
        timeout: 15000
      })
      await page.click('[data-test="tab-my-applications"]')
      await expect(
        page.locator('[data-test="empty-applications"], [data-test="application-item"]').first()
      ).toBeVisible({ timeout: 15000 })

      await Promise.all(pendingJsonChecks)

      expect(serverErrors, `HTTP 5xx detected: ${serverErrors.join('; ')}`).toEqual([])
      expect(
        privacyViolations,
        `PWA privacy violation detected: ${privacyViolations.join(' | ')}`
      ).toEqual([])
    })
  })
})
