import { test, expect } from '../../fixtures/login.ts'
import { clean } from '../../support/axios.ts'

test.describe('UI layout', () => {
  test.beforeEach(clean)
  test.afterAll(clean)

  test('authenticated user sees the processings list with empty state', { tag: '@smoke' }, async ({ page, goToWithAuth }) => {
    await goToWithAuth('/processings/processings', 'test_processings_user1')
    await expect(page.getByText(/n'avez pas encore créé de traitement/)).toBeVisible({ timeout: 10000 })
  })

  test('a failed list fetch shows the error, never the empty state, and can be retried', async ({ page, goToWithAuth }) => {
    await page.route('**/processings/api/v1/processings?*', route => route.fulfill({ status: 500, contentType: 'text/plain', body: 'list broken' }))
    await goToWithAuth('/processings/processings', 'test_processings_user1')
    await expect(page.getByText('list broken')).toBeVisible({ timeout: 10000 })
    await expect(page.getByText(/n'avez pas encore créé de traitement/)).toHaveCount(0)

    await page.unroute('**/processings/api/v1/processings?*')
    await page.getByRole('button', { name: 'Réessayer' }).click()
    await expect(page.getByText(/n'avez pas encore créé de traitement/)).toBeVisible()
  })
})
