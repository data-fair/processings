import { test } from '@playwright/test'
import assert from 'node:assert/strict'
import { anonymousAx, axiosAuth } from '../../support/axios.ts'

test.describe('health', () => {
  test('ping answers ok without cache', async () => {
    const res = await anonymousAx.get('/api/ping')
    assert.equal(res.status, 200)
    assert.equal(res.data, 'ok')
    assert.match(String(res.headers['cache-control']), /no-store/)
  })

  test('the former ping path is gone', async () => {
    // unknown api paths still fall through to the UI here (no /api 404 handler)
    const res = await anonymousAx.get('/api/v1/_ping', { validateStatus: () => true })
    assert.notEqual(res.data, 'ok')
  })

  test('admin status lists the own dependencies of the service', async () => {
    await assert.rejects(anonymousAx.get('/api/v1/admin/status'), (err: any) => err.status === 401)
    const superadmin = await axiosAuth({ email: 'test_processings_superadmin@test.com', adminMode: true })
    const res = await superadmin.get('/api/v1/admin/status')
    assert.equal(res.data.status, 'ok')
    assert.deepEqual(res.data.details.map((d: any) => d.name), ['mongodb', 'data-dir'])
  })
})
