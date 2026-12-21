import { test, expect } from '@playwright/test'

test.describe('Profile View', () => {
  test.beforeEach(async ({ page }) => {
    // Login before each test
    const { login } = await import('./helpers/auth')
    await login(page)

    // Navigate to profile page
    await page.goto('/app/IStaff')
    await page.waitForLoadState('networkidle')
  })

  test('should display user profile information', async ({ page }) => {
    // Profile header displays user full name in h2
    await expect(page.locator('.vanguard-profile-view h2')).toBeVisible({ timeout: 15000 })

    // Contact details section
    await expect(page.getByRole('heading', { name: 'Datos de Contacto' })).toBeVisible({
      timeout: 15000
    })
    await expect(page.locator('.data-label', { hasText: 'Correo Electrónico' })).toBeVisible({
      timeout: 15000
    })
    await expect(page.locator('.data-value').first()).toBeVisible({ timeout: 15000 })
  })

  test('should display preferences and account security sections', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Preferencias de Sistema' })).toBeVisible({
      timeout: 15000
    })
    await expect(page.getByRole('heading', { name: 'Seguridad de la Cuenta' })).toBeVisible({
      timeout: 15000
    })
    await expect(page.getByRole('heading', { name: 'Cambiar Contraseña' })).toBeVisible({
      timeout: 15000
    })
  })
})
