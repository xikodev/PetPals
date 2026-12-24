import { getCurrentSession } from './auth.js'

async function request(path, method = 'GET', values) {
  const headers = {}
  if (method !== 'GET') {
    const session = await getCurrentSession()
    if (!session?.user || !session.csrfToken) throw new Error('Sign in before managing your listings.')
    headers['X-CSRF-Token'] = session.csrfToken
  }
  if (values !== undefined) headers['Content-Type'] = 'application/json'
  const response = await fetch(`/api/listings${path}`, {
    method,
    credentials: 'same-origin',
    headers,
    body: values === undefined ? undefined : JSON.stringify(values),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(result.error || `Could not ${method === 'GET' ? 'load' : 'save'} your listings (${response.status}).`)
  }
  return result
}

export async function getMyListings() {
  return (await request('/mine')).listings
}

// Only active service types are returned.
export async function getServiceTypes() {
  return (await request('/types')).service_types
}

export async function createListing(values) {
  return (await request('', 'POST', values)).listing
}
