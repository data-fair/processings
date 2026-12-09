import { test, expect } from '../../fixtures/login.ts'
import { axiosAuth, clean, waitForRunStatus } from '../../support/axios.ts'
import { publishFixturePlugin } from '../../support/registry.ts'

test.describe('processing created from the UI', () => {
  test.beforeEach(clean)
  test.afterAll(clean)

  test('create, activate with the default config, then run', { tag: '@smoke' }, async ({ page, goToWithAuth }) => {
    test.slow()
    const superadmin = await axiosAuth('test_processings_superadmin@test.com')
    const fixture = await publishFixturePlugin({ name: '@data-fair/processing-hello-world', version: '1.2.2' })

    await goToWithAuth('/processings/processings/new', 'test_processings_superadmin')
    await page.getByRole('textbox', { name: 'Rechercher un plugin' }).fill('hello')
    await page.locator('.v-card').filter({ hasText: /hello/i }).first().click()
    await page.getByRole('textbox', { name: 'Titre', exact: true }).fill('Smoke processing')
    await page.getByRole('button', { name: 'Créer' }).click()
    await expect(page).toHaveURL(url => /\/processings\/processings\/[^/]+$/.test(url.pathname) && !url.pathname.endsWith('/new'), { timeout: 20_000 })
    const id = page.url().split('/').pop()!

    const created = (await superadmin.get(`/api/v1/processings/${id}`)).data
    expect(created.plugin).toBe(fixture.pluginId)
    expect(created.config).toBeUndefined()

    // the plugin config is left untouched: its defaults are what gets saved with the activation
    await expect(page.locator('.vjsf')).toBeVisible({ timeout: 20_000 })
    const patchBodies: any[] = []
    page.on('request', (req) => { if (req.method() === 'PATCH') patchBodies.push(req.postDataJSON()) })
    await page.getByLabel('Actif').check()
    const saveBtn = page.getByRole('button', { name: 'Enregistrer' })
    await saveBtn.click()
    await expect(saveBtn).toHaveCount(0, { timeout: 10_000 })
    await expect(page.getByText('Traitement enregistré !')).toBeVisible()
    expect(patchBodies).toHaveLength(1)
    expect(patchBodies[0]).toMatchObject({ active: true, config: { datasetMode: 'create' } })

    const saved = (await superadmin.get(`/api/v1/processings/${id}`)).data
    expect(saved.active).toBe(true)
    const config = (await superadmin.get(`/api/v1/processings/${id}/config`)).data
    expect(config.datasetMode).toBe('create')
    expect(config.message).toBeTruthy()

    await page.getByText('Exécuter', { exact: true }).click()
    await page.getByRole('button', { name: 'Déclencher manuellement' }).click()
    await expect.poll(async () => (await superadmin.get('/api/v1/runs', { params: { processing: id } })).data.count).toBe(1)
    const run = (await superadmin.get('/api/v1/runs', { params: { processing: id } })).data.results[0]
    expect((await waitForRunStatus(run._id, 'finished', 60_000)).status).toBe('finished')
  })
})
