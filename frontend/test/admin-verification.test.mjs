import assert from 'node:assert/strict'
import { test } from 'node:test'
import { adminAccess, verificationNotice, reviewPayload } from '../src/api/verification.js'
import { AdminApiError, createAdminApi } from '../src/api/admin.js'

const admin = { id: 1, role: 'administrator', verification_status: 'approved' }
const session = { user: admin, csrfToken: 'test-csrf-token' }
const json = (data, status = 200) => Response.json(data, { status })

for (const [label, status, user, expected] of [
  ['guest', 'guest', null, 'guest'],
  ['loading', 'loading', null, 'loading'],
  ['session error', 'error', null, 'error'],
  ['owner', 'authenticated', { role: 'owner' }, 'forbidden'],
  ['helper', 'authenticated', { role: 'helper' }, 'forbidden'],
  ['missing user', 'authenticated', null, 'forbidden'],
  ['administrator', 'authenticated', admin, 'allowed'],
]) {
  test(`access policy: ${label}`, () => assert.equal(adminAccess(status, user), expected))
}

for (const role of ['owner', 'helper']) {
  test(`${role} notices follow backend status including name-change reset`, () => {
    assert.equal(verificationNotice({ role, verification_status: 'rejected' }), 'rejected')
    assert.equal(verificationNotice({ role, verification_status: 'pending' }), 'pending')
    assert.equal(verificationNotice({ role, verification_status: 'approved' }), null)
    assert.equal(verificationNotice({ role, verification_status: 'unknown' }), null)
  })
}

test('guests and administrators receive no verification banner', () => {
  assert.equal(verificationNotice(null), null)
  assert.equal(verificationNotice({ ...admin, verification_status: 'pending' }), null)
})

test('rejection reason validation and approval default', () => {
  assert.deepEqual(reviewPayload('approve'), {})
  assert.deepEqual(reviewPayload('approve', '  checked  '), { reason: 'checked' })
  assert.deepEqual(reviewPayload('reject', ' x '), { reason: 'x' })
  assert.equal(reviewPayload('reject', 'a'.repeat(1000)).reason.length, 1000)
  assert.throws(() => reviewPayload('reject', '   '))
  assert.throws(() => reviewPayload('reject', 'a'.repeat(1001)))
  assert.throws(() => reviewPayload('approve', 'a'.repeat(1001)))
  assert.throws(() => reviewPayload('approve', null))
  assert.throws(() => reviewPayload('delete', 'x'))
})

test('queue uses same-origin credentials, pagination and abort signal', async () => {
  const signal = new AbortController().signal
  const api = createAdminApi({ request: async (url, options) => {
    assert.equal(url, '/api/admin/verifications?limit=51&offset=50')
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.signal, signal)
    return json({ profiles: [], limit: 51, offset: 50 })
  } })
  assert.deepEqual(await api.getVerifications(50, signal), { profiles: [], hasNext: false })
  await assert.rejects(api.getVerifications(-1), /Invalid queue offset/)
})

test('a full page offers Next only when another profile exists', async () => {
  const profiles = Array.from({ length: 50 }, (_, i) => ({ id: i + 1 }))
  const api = createAdminApi({ request: async () => json({ profiles }) })
  assert.deepEqual(await api.getVerifications(), { profiles, hasNext: false })
  profiles.push({ id: 51 })
  assert.deepEqual(await api.getVerifications(), { profiles: profiles.slice(0, 50), hasNext: true })
})

test('approval and rejection send the existing session CSRF token and valid body', async () => {
  const calls = []
  const api = createAdminApi({ getSession: async () => session, request: async (url, options) => {
    calls.push({ url, options })
    return json({ profile: { id: 2, verification_status: url.endsWith('approve') ? 'approved' : 'rejected' } })
  } })
  assert.equal((await api.reviewVerification(2, 'approve')).profile.verification_status, 'approved')
  assert.equal((await api.reviewVerification(2, 'reject', '  Incorrect name  ')).profile.verification_status, 'rejected')
  assert.deepEqual(calls.map(c => c.url), ['/api/admin/verifications/2/approve', '/api/admin/verifications/2/reject'])
  assert.deepEqual(calls.map(c => JSON.parse(c.options.body)), [{}, { reason: 'Incorrect name' }])
  for (const { options } of calls) {
    assert.equal(options.method, 'POST')
    assert.equal(options.credentials, 'same-origin')
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.equal(options.headers['X-CSRF-Token'], session.csrfToken)
  }
  await assert.rejects(api.reviewVerification(2, 'reject', '  '), /reason/)
  await assert.rejects(api.reviewVerification(0, 'approve'), /Invalid profile ID/)
  assert.equal(calls.length, 2)
})

for (const [label, value, status] of [
  ['guest', null, 401],
  ['owner', { user: { role: 'owner' }, csrfToken: 'x' }, 403],
  ['helper', { user: { role: 'helper' }, csrfToken: 'x' }, 403],
]) {
  test(`review request blocked for ${label}`, async () => {
    const api = createAdminApi({ getSession: async () => value, request: () => assert.fail('Unexpected write') })
    await assert.rejects(api.reviewVerification(2, 'approve'), e => e instanceof AdminApiError && e.status === status)
  })
}

test('missing CSRF token prevents review submission', async () => {
  const api = createAdminApi({ getSession: async () => ({ user: admin }), request: () => assert.fail('Unexpected write') })
  await assert.rejects(api.reviewVerification(2, 'approve'), /Security token missing/)
})

for (const status of [401, 403, 404, 409, 503]) {
  test(`API error ${status} is preserved for the UI`, async () => {
    const api = createAdminApi({ getSession: async () => session, request: async () => json({ error: 'Test failure' }, status) })
    await assert.rejects(api.getVerifications(), e => e instanceof AdminApiError && e.status === status && e.message === 'Test failure')
    await assert.rejects(api.reviewVerification(2, 'approve'), e => e instanceof AdminApiError && e.status === status)
  })
}

test('non-JSON and malformed successful queue responses fail safely', async () => {
  const api = createAdminApi({ request: async () => new Response('bad', { status: 503 }) })
  await assert.rejects(api.getVerifications(), e => e.status === 503)
  const invalid = createAdminApi({ request: async () => json({}) })
  await assert.rejects(invalid.getVerifications(), /invalid/)
})
