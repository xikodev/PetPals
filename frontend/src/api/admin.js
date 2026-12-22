import { getCurrentSession } from './auth.js'
import { isAdministrator, reviewPayload } from './verification.js'

export const VERIFICATION_PAGE_SIZE = 50

export class AdminApiError extends Error {
  constructor(message, status) {
    super(message)
    this.status = status
  }
}

async function readResponse(response) {
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new AdminApiError(data?.error || `Verification request failed (${response.status}).`, response.status)
  }
  if (!data) throw new Error('The server returned an invalid verification response.')
  return data
}

// Dependency injection allows testing the client without changing authentication.
export function createAdminApi({ request = fetch, getSession = getCurrentSession } = {}) {
  async function getVerifications(offset = 0, signal) {
    if (!Number.isInteger(offset) || offset < 0 || offset > 2147483647) {
      throw new Error('Invalid queue offset.')
    }
    // Request one extra profile so a full final page doesn't enable Next.
    const data = await readResponse(await request(
      `/api/admin/verifications?limit=${VERIFICATION_PAGE_SIZE + 1}&offset=${offset}`,
      { credentials: 'same-origin', signal },
    ))
    if (!Array.isArray(data.profiles)) throw new Error('The verification queue response is invalid.')
    return {
      profiles: data.profiles.slice(0, VERIFICATION_PAGE_SIZE),
      hasNext: data.profiles.length > VERIFICATION_PAGE_SIZE,
    }
  }

  async function reviewVerification(id, action, reason) {
    if (!Number.isInteger(id) || id < 1 || id > 2147483647) throw new Error('Invalid profile ID.')
    const body = reviewPayload(action, reason)
    const session = await getSession()
    if (!session?.user) throw new AdminApiError('Sign in again to review profiles.', 401)
    if (!isAdministrator(session.user)) throw new AdminApiError('Administrator access is required.', 403)
    if (!session.csrfToken) throw new Error('Security token missing. Refresh the page and try again.')
    return readResponse(await request(`/api/admin/verifications/${id}/${action}`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken },
      body: JSON.stringify(body),
    }))
  }

  return { getVerifications, reviewVerification }
}

export const { getVerifications, reviewVerification } = createAdminApi()
