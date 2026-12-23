import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getVerifications, reviewVerification, VERIFICATION_PAGE_SIZE } from '../api/admin.js'
import { reviewPayload } from '../api/verification.js'
import './AdminVerificationPage.css'

function displayDate(value) {
  const date = new Date(value)
  return value && !Number.isNaN(date.getTime()) ? date.toLocaleDateString() : '—'
}

const roleLabels = { owner: 'Pet owner', helper: 'Pet helper' }

export default function AdminVerificationPage() {
  const [query, setQuery] = useState({ offset: 0, revision: 0 })
  const [snapshot, setSnapshot] = useState(null)
  const [selection, setSelection] = useState(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState(null)
  const inFlight = useRef(false)
  const current = snapshot?.query === query ? snapshot : null
  const profiles = current?.profiles ?? []
  const loading = !current
  const locked = loading || saving

  useEffect(() => {
    const controller = new AbortController()
    getVerifications(query.offset, controller.signal).then(
      result => {
        if (!controller.signal.aborted) setSnapshot({ query, profiles: result.profiles, hasNext: result.hasNext })
      },
      error => {
        if (!controller.signal.aborted) setSnapshot({ query, error })
      },
    )
    return () => controller.abort()
  }, [query])

  useEffect(() => {
    if (selection) document.getElementById('review-reason')?.focus()
  }, [selection])

  function loadPage(offset) {
    setSelection(null)
    setReason('')
    setQuery(previous => ({ offset, revision: previous.revision + 1 }))
  }

  function selectReview(profile, action) {
    setNotice(null)
    setReason('')
    setSelection({ profile, action })
  }

  async function submitReview(event) {
    event.preventDefault()
    if (!selection || locked || inFlight.current) return
    try {
      reviewPayload(selection.action, reason)
    } catch (error) {
      setNotice({ error: true, text: error.message })
      return
    }
    inFlight.current = true
    setSaving(true)
    setNotice(null)
    try {
      await reviewVerification(selection.profile.id, selection.action, reason)
      setNotice({ error: false, text: selection.action === 'approve' ? 'Profile approved.' : 'Profile rejected.' })
      loadPage(0)
    } catch (error) {
      if (error.status === 409 || error.status === 404) {
        setNotice({ error: true, text: 'This profile is no longer available for review. The queue has been refreshed.' })
        loadPage(0)
      } else if (error.status === 401 || error.status === 403) {
        setNotice({ error: true, text: 'Your session or permission could not be verified. The queue has been refreshed.' })
        loadPage(0)
      } else {
        setNotice({ error: true, text: `${error.message} Refresh the queue before retrying if the result is uncertain.` })
      }
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  const error = current?.error
  const reasonLength = reason.trim().length
  const invalidReason = reasonLength > 1000 || (selection?.action === 'reject' && reasonLength === 0)

  return (
    <section aria-labelledby="verification-title">
      <header className="admin-page-header">
        <div>
          <p className="admin-eyebrow">User management</p>
          <h1 id="verification-title">Verification queue</h1>
          <p>Review profiles awaiting approval, oldest first.</p>
        </div>
        <button type="button" className="admin-button admin-secondary" disabled={locked} onClick={() => { setNotice(null); loadPage(0) }}>
          <i className="fa-solid fa-rotate" aria-hidden="true" /> Refresh queue
        </button>
      </header>
      {notice && <p className={`admin-notice ${notice.error ? 'admin-error' : ''}`} role={notice.error ? 'alert' : 'status'}>{notice.text}</p>}
      {loading && <div className="admin-panel"><p role="status">Loading verification queue…</p></div>}
      {error && (
        <div className="admin-panel" role="alert">
          <h2>{error.status === 401 ? 'Sign-in required' : error.status === 403 ? 'Access denied' : 'Could not load the queue'}</h2>
          <p>{error.message}</p>
          {error.status === 401 && <Link to="/login">Sign in</Link>}
          {error.status === 403 && <Link to="/">Return to PetPals</Link>}
          {![401, 403].includes(error.status) && <button className="admin-button admin-secondary" type="button" onClick={() => loadPage(query.offset)}>Try again</button>}
        </div>
      )}
      {selection && !error && !loading && (
        <form className="admin-panel admin-review" onSubmit={submitReview} aria-labelledby="review-title">
          <h2 id="review-title">{selection.action === 'approve' ? 'Approve' : 'Reject'} profile</h2>
          <p><strong>{selection.profile.first_name} {selection.profile.last_name}</strong> · {selection.profile.email}</p>
          <label htmlFor="review-reason">Review reason ({selection.action === 'reject' ? 'required' : 'optional'})</label>
          <textarea id="review-reason" rows={4} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} required={selection.action === 'reject'} disabled={saving} aria-describedby="review-hint" />
          <p id="review-hint" className="admin-hint">{reason.length}/1000 characters. {selection.action === 'reject' ? 'Enter a non-blank reason.' : 'Leave blank to use the default approval reason.'}</p>
          <div className="admin-actions">
            <button type="submit" className={`admin-button ${selection.action === 'approve' ? 'admin-approve' : 'admin-reject'}`} disabled={locked || invalidReason}>{saving ? 'Submitting…' : `Confirm ${selection.action === 'approve' ? 'approval' : 'rejection'}`}</button>
            <button type="button" className="admin-button admin-secondary" disabled={saving} onClick={() => { setSelection(null); setReason(''); setNotice(null) }}>Cancel</button>
          </div>
        </form>
      )}
      {!loading && !error && (
        <div className="admin-panel admin-queue">
          <div className="admin-queue-heading"><h2>Pending profiles</h2><span>{profiles.length} on this page</span></div>
          {profiles.length === 0 ? (
            <div className="admin-empty">
              <i className="fa-solid fa-inbox" aria-hidden="true" />
              <h3>{query.offset === 0 ? 'You’re all caught up' : 'No profiles on this page'}</h3>
              <p>{query.offset === 0 ? 'There are no profiles awaiting verification.' : 'The queue may have changed. Refresh or go back a page.'}</p>
            </div>
          ) : (
            <div className="admin-table-scroll">
              <table className="admin-table">
                <thead><tr><th scope="col">Profile</th><th scope="col">Role</th><th scope="col">Submitted</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
                <tbody>{profiles.map(profile => (
                  <tr key={profile.id}>
                    <th scope="row"><strong>{profile.first_name} {profile.last_name}</strong><span>{profile.email}</span></th>
                    <td>{roleLabels[profile.role] ?? profile.role}</td>
                    <td>{displayDate(profile.created_at)}</td>
                    <td><span className="admin-pending">Pending</span></td>
                    <td><div className="admin-actions">
                      <button type="button" className="admin-button admin-approve" disabled={locked} onClick={() => selectReview(profile, 'approve')} aria-label={`Approve ${profile.first_name} ${profile.last_name}`}>Approve</button>
                      <button type="button" className="admin-button admin-reject" disabled={locked} onClick={() => selectReview(profile, 'reject')} aria-label={`Reject ${profile.first_name} ${profile.last_name}`}>Reject</button>
                    </div></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
          <div className="admin-pagination" aria-label="Queue pagination">
            <button type="button" className="admin-button admin-secondary" disabled={locked || query.offset === 0} onClick={() => loadPage(Math.max(0, query.offset - VERIFICATION_PAGE_SIZE))}>Previous</button>
            <span>Page {Math.floor(query.offset / VERIFICATION_PAGE_SIZE) + 1}</span>
            <button type="button" className="admin-button admin-secondary" disabled={locked || !current.hasNext || query.offset > 2147483647 - VERIFICATION_PAGE_SIZE} onClick={() => loadPage(query.offset + VERIFICATION_PAGE_SIZE)}>Next</button>
          </div>
        </div>
      )}

    </section>
  )
}
