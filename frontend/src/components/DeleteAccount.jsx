import { useState } from 'react'
import { deleteMyAccount } from '../api/profile.js'

export default function DeleteAccount({ disabled, onDeleted, onBusyChange }) {
  const [confirming, setConfirming] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')

  async function handleDelete(event) {
    event.preventDefault()
    if (confirmation !== 'DELETE' || deleting || disabled) return
    setDeleting(true)
    onBusyChange(true)
    setError('')
    try {
      await deleteMyAccount()
      onDeleted()
    } catch (failure) {
      setError(failure.message)
    } finally {
      setDeleting(false)
      onBusyChange(false)
    }
  }

  function cancel() {
    setConfirming(false)
    setConfirmation('')
    setError('')
  }

  return (
    <section className="account-deletion" aria-labelledby="delete-account-heading">
      <h2 id="delete-account-heading">Delete account</h2>
      <p>Your profile and personal account data will be removed. Your listings will be taken down.
        Shared booking history will be kept with your details anonymized. This cannot be undone.</p>
      <p>Finish or resolve pending and active bookings first.</p>
      {!confirming ? (
        <button type="button" className="delete-account-button" disabled={disabled}
          onClick={() => setConfirming(true)}>Delete my account</button>
      ) : (
        <form onSubmit={handleDelete}>
          <label htmlFor="delete-account-confirmation">Type DELETE to confirm</label>
          <input id="delete-account-confirmation" value={confirmation}
            onChange={event => setConfirmation(event.target.value)} autoComplete="off"
            spellCheck={false} disabled={disabled || deleting} required />
          <div className="profile-form-actions">
            <button type="submit" className="delete-account-button"
              disabled={disabled || deleting || confirmation !== 'DELETE'}>
              {deleting ? 'Deleting account…' : 'Permanently delete my account'}
            </button>
            <button type="button" disabled={deleting} onClick={cancel}>Cancel</button>
          </div>
          {deleting && <p role="status">Deleting your account…</p>}
          {error && <p className="profile-message profile-message-error" role="alert">{error}</p>}
        </form>
      )}
    </section>
  )
}
