import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getCurrentUser } from '../api/auth.js'
import { getMyBookings } from '../api/bookings.js'
import BookingStatus from '../components/BookingStatus.jsx'
import { formatPeriod, fullName } from '../utils/format.js'
import './BookingsPage.css'

function BookingList({ bookings, isHelper }) {
  return (
    <ul className="bookings-list">
      {bookings.map((booking) => (
        <li key={booking.id}>
          <Link className="booking-card" to={`/bookings/${booking.id}`}>
            <span className="booking-card-top">
              <strong>
                {booking.service_type} for {booking.pet.name}
              </strong>
              <BookingStatus status={booking.status} />
            </span>
            <span>{formatPeriod(booking.starts_at, booking.ends_at)}</span>
            <span>
              {isHelper ? `Owner: ${fullName(booking.owner)}` : `Helper: ${fullName(booking.helper)}`} ·{' '}
              {booking.total_price} EUR
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}

// One page for both roles: a helper sees the requests waiting for an answer first.
export default function BookingsPage() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    Promise.all([getMyBookings(), getCurrentUser()]).then(
      ([bookings, user]) => {
        if (active) setData({ bookings, isHelper: user?.role === 'helper' })
      },
      (problem) => {
        if (active) setError(problem.message)
      },
    )

    return () => {
      active = false
    }
  }, [])

  if (error) return <p role="alert">{error}</p>
  if (!data) return <p>Loading your bookings…</p>

  const { bookings, isHelper } = data
  const requests = isHelper ? bookings.filter((booking) => booking.status === 'requested') : []
  const others = bookings.filter((booking) => !requests.includes(booking))

  return (
    <section className="bookings-page">
      <h1>My bookings</h1>

      {bookings.length === 0 && (
        <p className="bookings-empty">
          {isHelper ? 'You have no booking requests yet.' : 'You have not booked any services yet.'}
        </p>
      )}

      {requests.length > 0 && (
        <>
          <h2>Waiting for your answer</h2>
          <BookingList bookings={requests} isHelper />
        </>
      )}

      {others.length > 0 && (
        <>
          {requests.length > 0 && <h2>Other bookings</h2>}
          <BookingList bookings={others} isHelper={isHelper} />
        </>
      )}
    </section>
  )
}
