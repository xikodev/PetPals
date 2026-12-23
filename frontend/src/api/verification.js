export function isAdministrator(user) {
  return user?.role === 'administrator'
}

export function adminAccess(status, user) {
  if (status === 'loading' || status === 'error' || status === 'guest') return status
  return status === 'authenticated' && isAdministrator(user) ? 'allowed' : 'forbidden'
}

export function verificationNotice(user) {
  if (!['owner', 'helper'].includes(user?.role)) return null
  if (user.verification_status === 'pending') return 'pending'
  if (user.verification_status === 'rejected') return 'rejected'
  return null
}

export function reviewPayload(action, reason = '') {
  if (!['approve', 'reject'].includes(action)) throw new Error('Invalid review action.')
  if (typeof reason !== 'string') throw new Error('Review reason must be text.')
  const trimmed = reason.trim()
  if (trimmed.length > 1000 || (action === 'reject' && !trimmed)) {
    throw new Error('Enter a reason of 1–1000 characters.')
  }
  return trimmed ? { reason: trimmed } : {}
}
