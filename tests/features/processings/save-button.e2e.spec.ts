import type { WebSocketRoute } from '@playwright/test'
import { test, expect } from '../../fixtures/login.ts'
import { axiosAuth, clean } from '../../support/axios.ts'
import { publishFixturePlugin } from '../../support/registry.ts'

/**
 * Explicit save on the processing edit page: edits are no longer PATCHed on
 * every form change, they wait for the "Enregistrer" button in the right-hand
 * actions. Unsaved changes are protected by a leave guard.
 */
test.describe('processing edit page — explicit save', () => {
  test.beforeEach(clean)
  test.afterAll(clean)

  const setup = async () => {
    const superadmin = await axiosAuth('test_processings_superadmin@test.com')
    const fixture = await publishFixturePlugin({
      name: '@data-fair/processing-hello-world',
      version: '1.2.2'
    })
    const processing = (await superadmin.post('/api/v1/processings', {
      title: 'Save e2e processing',
      plugin: fixture.pluginId,
      owner: { type: 'user', id: 'test_processings_superadmin', name: 'Test Super Admin' }
    })).data
    return { superadmin, id: processing._id as string }
  }

  test('save button appears on edit, cancel restores, save persists', { tag: '@smoke' }, async ({ page, goToWithAuth }) => {
    const { superadmin, id } = await setup()
    await goToWithAuth(`/processings/processings/${id}`, 'test_processings_superadmin')
    await expect(page.locator('.vjsf')).toBeVisible({ timeout: 20000 })
    // an available plugin: the form renders and no broken-plugin banner shows (regression: the
    // registry artefact was fetched under the API base URL, 404, every processing looked broken)
    await expect(page.getByText(/Plugin indisponible/)).toHaveCount(0)
    // first "Titre" field is the processing title, the plugin config has one too
    const titleField = page.getByLabel('Titre', { exact: true }).first()
    await expect(titleField).toHaveValue('Save e2e processing')

    const saveBtn = page.getByRole('button', { name: 'Enregistrer' })
    const cancelBtn = page.getByRole('button', { name: 'Annuler' })
    await expect(saveBtn).toHaveCount(0)

    // Edit → save/cancel appear, nothing is PATCHed yet.
    const patches: string[] = []
    page.on('request', (req) => { if (req.method() === 'PATCH') patches.push(req.url()) })
    await titleField.fill('Renamed processing')
    await titleField.blur()
    await expect(saveBtn).toBeVisible()
    await expect(cancelBtn).toBeVisible()
    expect(patches).toHaveLength(0)
    expect((await superadmin.get(`/api/v1/processings/${id}`)).data.title).toBe('Save e2e processing')

    // Cancel restores the last saved value and hides the buttons.
    await cancelBtn.click()
    await expect(titleField).toHaveValue('Save e2e processing')
    await expect(saveBtn).toHaveCount(0)

    // Save persists the edit.
    await titleField.fill('Renamed processing')
    await titleField.blur()
    await saveBtn.click()
    await expect(saveBtn).toHaveCount(0, { timeout: 10000 })
    expect(patches).toHaveLength(1)
    expect((await superadmin.get(`/api/v1/processings/${id}`)).data.title).toBe('Renamed processing')
  })

  test('a config patched by a run during an edit survives the save', async ({ page, goToWithAuth }) => {
    const { superadmin, id } = await setup()
    const config = { datasetMode: 'create', dataset: { title: 'Hello world' }, overwrite: false, message: 'Hello' }
    await superadmin.put(`/api/v1/processings/${id}/config`, config)

    // the page's websocket goes through as is, the test injects the patch-config message a run would send
    const channel = `processings/${id}/patch-config`
    let pageWs: WebSocketRoute | undefined
    let subscribed = false
    await page.routeWebSocket(/\/processings\/api\//, ws => {
      pageWs = ws
      const server = ws.connectToServer()
      ws.onMessage(message => {
        if (typeof message === 'string' && JSON.parse(message).channel === channel) subscribed = true
        server.send(message)
      })
    })
    const patchBodies: any[] = []
    page.on('request', (req) => { if (req.method() === 'PATCH') patchBodies.push(req.postDataJSON()) })

    await goToWithAuth(`/processings/processings/${id}`, 'test_processings_superadmin')
    await expect(page.locator('.vjsf')).toBeVisible({ timeout: 20000 })
    await expect.poll(() => subscribed).toBe(true)
    const titleField = page.getByLabel('Titre', { exact: true }).first()
    await titleField.fill('Renamed processing')
    await titleField.blur()
    const saveBtn = page.getByRole('button', { name: 'Enregistrer' })
    await expect(saveBtn).toBeVisible()

    // what the worker does on context.patchConfig(): the config is written, then the message sent
    const patch = { message: 'Patched by the run' }
    await superadmin.put(`/api/v1/processings/${id}/config`, { ...config, ...patch })
    pageWs!.send(JSON.stringify({ channel, data: { patch } }))

    await saveBtn.click()
    await expect(saveBtn).toHaveCount(0, { timeout: 10000 })
    const saved = (await superadmin.get(`/api/v1/processings/${id}`)).data
    expect(saved.title).toBe('Renamed processing')
    expect(saved.config.message).toBe('Patched by the run')
    expect(patchBodies).toHaveLength(1)
    expect(patchBodies[0]).toMatchObject({ title: 'Renamed processing' })
    expect(patchBodies[0]).not.toHaveProperty('config')
  })

  test('leave guard blocks navigation while there are unsaved changes', async ({ page, goToWithAuth }) => {
    const { id } = await setup()
    // Enter the edit page through the list so that going back is an in-app
    // router navigation (the breadcrumbs live in the parent frame).
    await goToWithAuth('/processings/processings', 'test_processings_superadmin')
    await page.getByText('Save e2e processing').first().click()
    // an in-app navigation: web-first assertion on the URL, no wait for a load event
    await expect(page).toHaveURL(new RegExp(`/processings/processings/${id}$`), { timeout: 20_000 })
    await expect(page.locator('.vjsf')).toBeVisible({ timeout: 20000 })
    // first "Titre" field is the processing title, the plugin config has one too
    const titleField = page.getByLabel('Titre', { exact: true }).first()
    await expect(titleField).toHaveValue('Save e2e processing')
    await titleField.fill('Unsaved title')
    await titleField.blur()
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible()

    // A popstate commits the URL before the router guard runs, so goBack()
    // resolves before the confirm() dialog: wait for the dialog itself, then
    // assert on the settled state.
    const dialogHandled = (action: 'dismiss' | 'accept') =>
      page.waitForEvent('dialog').then(dialog => dialog[action]())

    // Refuse to leave: the router reverts to the edit page, edit intact.
    let dialog = dialogHandled('dismiss')
    await page.goBack()
    await dialog
    await expect(page).toHaveURL(new RegExp(`/processings/processings/${id}$`))
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toBeVisible()
    await expect(titleField).toHaveValue('Unsaved title')

    // Accept: navigation goes through and the edit page is unmounted.
    dialog = dialogHandled('accept')
    await page.goBack()
    await dialog
    await expect(page).toHaveURL(/\/processings\/processings$/)
    await expect(page.getByRole('button', { name: 'Enregistrer' })).toHaveCount(0)
  })
})
