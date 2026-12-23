import { Link } from 'react-router-dom'
import { verificationNotice } from '../api/verification.js'
import './VerificationStatusBanner.css'

export default function VerificationStatusBanner({ user }) {
  const notice = verificationNotice(user)
  if (!notice) return null

  return (
    <aside className={`verification-banner verification-banner-${notice}`} aria-label="Account verification" role="status">
      <i className={`fa-solid ${notice === 'pending' ? 'fa-clock' : 'fa-circle-exclamation'}`} aria-hidden="true" />
      <div>
        <strong>{notice === 'pending' ? 'Your profile is pending verification' : 'Your profile verification was rejected'}</strong>
        <p>{notice === 'pending'
          ? 'An administrator needs to review your profile before you can take part in bookings. You can still edit your profile.'
          : 'You can still access and edit your profile. Correcting your name will return it to the verification queue.'}</p>
      </div>
      <Link to="/profile">My profile</Link>
    </aside>
  )
}
