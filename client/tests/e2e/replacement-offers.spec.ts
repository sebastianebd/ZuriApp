import { test, expect, type Page } from '@playwright/test'
import { login } from './helpers/auth'

function attachErrorMonitors(page: Page) {
  const consoleErrors: string[] = []
  const serverErrors: string[] = []

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text())
    }
  })

  page.on('response', (resp) => {
    if (resp.status() >= 500) {
      serverErrors.push(`${resp.status()} ${resp.url()}`)
    }
  })

  return { consoleErrors, serverErrors }
}

test.describe('Desktop — Bolsa de Reemplazos y Reemplazos Oficiales', () => {
  test.beforeEach(async ({ page }) => {
    await login(page)
  })

  test('Bolsa de Reemplazos renders list/empty state, filters status and opens modals without 5xx', async ({
    page
  }) => {
    const { consoleErrors, serverErrors } = attachErrorMonitors(page)

    await page.goto('/app/operaciones/bolsa-reemplazos')
    await page.waitForLoadState('networkidle')

    await expect(page.getByRole('heading', { name: 'Bolsa de Reemplazos' })).toBeVisible({
      timeout: 15000
    })

    // Either table with offers or empty state should render after loading completes
    await expect(page.locator('.loading-state-container')).toHaveCount(0, { timeout: 15000 })
    const tableVisible = await page.locator('table.vanguard-table').isVisible()
    const emptyVisible = await page.locator('.empty-state-container').isVisible()
    expect(tableVisible || emptyVisible).toBe(true)

    // Exercise status filter pills
    for (const label of ['Abiertas', 'Finalizadas', 'Completadas', 'Canceladas', 'Todas']) {
      await page.locator('.filter-pill-btn', { hasText: label }).click()
    }

    // Open create offer modal and verify it appears
    const createBtn = page.getByRole('button', { name: /Nueva Convocatoria/i })
    await expect(createBtn).toBeVisible()
    await createBtn.click()
    await expect(page.locator('.modal.show, .modal-dialog, [role="dialog"]').first()).toBeVisible({
      timeout: 5000
    })

    // Close create modal via Escape or close button
    const closeCreateBtn = page.locator('.modal.show .btn-close, [role="dialog"] .btn-close').first()
    if (await closeCreateBtn.isVisible()) {
      await closeCreateBtn.click()
    } else {
      await page.keyboard.press('Escape')
    }

    // If offers exist, open applicants modal on first row
    const firstRow = page.locator('table.vanguard-table tbody tr').first()
    if (await firstRow.isVisible()) {
      await firstRow.click()
      await expect(page.locator('.modal.show, .modal-dialog, [role="dialog"]').first()).toBeVisible({
        timeout: 5000
      })
    }

    expect(serverErrors, `HTTP 5xx detected: ${serverErrors.join('; ')}`).toEqual([])
    expect(consoleErrors, `Console errors detected: ${consoleErrors.join('; ')}`).toEqual([])
  })

  test('Reemplazos Oficiales renders table/empty state and opens Mapa de Cobertura modal without 5xx', async ({
    page
  }) => {
    const { consoleErrors, serverErrors } = attachErrorMonitors(page)

    await page.goto('/app/operaciones/reemplazos')
    await page.waitForLoadState('networkidle')

    await expect(page.getByRole('heading', { name: 'Gestión de Reemplazos' })).toBeVisible({
      timeout: 15000
    })

    const hasEmptyState = await page.locator('.empty-state-container').isVisible()
    const hasTable = await page.locator('.table-container table').isVisible()
    expect(hasEmptyState || hasTable).toBe(true)

    // Open coverage map modal
    const coverageBtn = page.getByRole('button', { name: /Mapa de Cobertura/i })
    await expect(coverageBtn).toBeVisible()
    await coverageBtn.click()
    await expect(page.locator('.modal.show, .modal-dialog, [role="dialog"]').first()).toBeVisible({
      timeout: 5000
    })

    expect(serverErrors, `HTTP 5xx detected: ${serverErrors.join('; ')}`).toEqual([])
    expect(consoleErrors, `Console errors detected: ${consoleErrors.join('; ')}`).toEqual([])
  })
})
