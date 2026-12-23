import { getCurrentSession } from './auth.js'

export async function getMyProfile() {
  const response = await fetch('/api/users/me', {
    credentials: 'same-origin',
  })

  if (!response.ok) {
    throw new Error(`Could not load your profile (${response.status})`)
  }

  return response.json()
}

export async function updateMyProfile(changes) {
  const session = await getCurrentSession()

  if (!session) {
    throw new Error('You need to be logged in to edit your profile.')
  }

  if (!session.csrfToken) {
    throw new Error('The security token for editing your profile is missing.')
  }

  const response = await fetch('/api/users/me', {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': session.csrfToken,
    },
    body: JSON.stringify(changes),
  })

  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw new Error(result.error || `Could not save your profile (${response.status})`)
  }

  return response.json()
}
export async function deleteMyAccount() {
  const session = await getCurrentSession()
  if (!session?.user || !session.csrfToken) {
    throw new Error('Please sign in again before deleting your account.')
  }
  const response = await fetch('/api/users/me', {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrfToken },
    body: JSON.stringify({ confirmation: 'DELETE' }),
  })
  if (!response.ok) {
    const result = await response.json().catch(() => ({}))
    throw new Error(result.error || 'Could not delete your account. Please try again.')
  }
}
