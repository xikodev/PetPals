import { Link, Navigate, Outlet, useOutletContext } from 'react-router-dom'
import { adminAccess } from '../api/verification.js'
import '../pages/AdminVerificationPage.css'

export default function RequireAdmin() {
  const context = useOutletContext()
  const access = adminAccess(context.status, context.user)

  if (access === 'guest') return <Navigate to="/login" replace />
  if (access === 'allowed') return <Outlet context={context} />

  return (
    <section className="admin-access">
      {access === 'loading' ? <p role="status">Checking administrator access…</p> : (
        <>
          <h1>{access === 'error' ? 'Unable to check access' : 'Access denied'}</h1>
          <p role="alert">{access === 'error'
            ? 'Could not check your login. Refresh the page to try again.'
            : 'Only administrators can access this area.'}</p>
          <Link to="/">Return to PetPals</Link>
        </>
      )}
    </section>
  )
}
