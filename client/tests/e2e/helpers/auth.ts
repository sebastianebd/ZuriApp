import { expect, type Page } from '@playwright/test'

export interface E2ECredentials {
  rut: string
  password: string
}

/**
 * Reads E2E credentials from environment variables without hardcoded fallbacks.
 * Fails immediately with a descriptive error if either variable is missing.
 */
export function getE2ECredentials(): E2ECredentials {
  const rut = process.env.E2E_RUT?.trim()
  const password = process.env.E2E_PASSWORD?.trim()

  const missing: string[] = []
  if (!rut) missing.push('E2E_RUT')
  if (!password) missing.push('E2E_PASSWORD')

  if (missing.length > 0) {
    throw new Error(
      `Missing required E2E credentials: ${missing.join(', ')}. ` +
        'Configure them in client/.env.e2e (local) or as environment secrets (CI).'
    )
  }

  return { rut: rut!, password: password! }
}

/**
 * Performs login and waits for successful authentication
 */
export async function login(page: Page) {
  const { rut, password } = getE2ECredentials()

  // Navigate to login page
  await page.goto('/')
  await page.waitForLoadState('networkidle')

  // Fill credentials
  await page.fill('#rut', rut)
  await page.fill('input[type="password"]', password)

  // Click login button and wait for the API response
  // We accept any status here to fail fast if it's not 200, instead of waiting for timeout
  const loginResponsePromise = page.waitForResponse((resp) =>
    resp.url().includes('/api/auth/login')
  )
  await page.click('button[type="submit"]')
  const response = await loginResponsePromise

  if (response.status() !== 200) {
    let errorMsg = `Login failed with status ${response.status()}`
    try {
      const body = await response.text()
      errorMsg += ` Body: ${body}`
    } catch {
      errorMsg += ' (Could not read body)'
    }
    console.error(errorMsg)
  }
  expect(response.status()).toBe(200)

  // Wait for successful redirect away from login page
  await page.waitForURL(/\/app/, { timeout: 15000 })

  // Wait for auth to be fully ready in sessionStorage
  await page.waitForFunction(
    () => {
      const auth = sessionStorage.getItem('auth')
      if (!auth) return false
      try {
        const parsed = JSON.parse(auth)
        return !!parsed.accessToken && !!parsed.authReady
      } catch {
        return false
      }
    },
    null,
    { timeout: 10000 }
  )
}
