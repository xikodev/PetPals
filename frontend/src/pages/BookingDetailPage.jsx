import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getCurrentUser } from '../api/auth.js'
import { acceptBooking, declineBooking, getBooking } from '../api/bookings.js'
import BookingStatus from '../components/BookingStatus.jsx'
import { formatPeriod, fullName } from '../utils/format.js'
// The buttons and messages share their styles with My pets.
import './MyPetsPage.css'
import './BookingsPage.css'

const DECISIONS = {
  accept: {
    send: acceptBooking,
    question: 'Accept this request? You cannot cancel it later in the app.',
    confirm: 'Yes, accept',
    done: 'You accepted the request.',
  },
  decline: {
    send: declineBooking,
    question: 'Decline this request? This cannot be undone.',
    confirm: 'Yes, decline',
    done: 'You declined the request.',
  },
}

// Name, rating and reviews of the other person in the booking.
function Person({ title, person }) {
  return (
    <section className="booking-section">
      <h2>{title}</h2>
      <p>
        <strong>{fullName(person)}</strong>
      </p>
      {person.reviews.length === 0 ? (
        <p>No reviews yet.</p>
      ) : (
        <>
          <p>
            Rating {person.average_rating} out of 5 ({person.reviews.length}{' '}
            {person.reviews.length === 1 ? 'review' : 'reviews'})
          </p>
          <ul className="booking-reviews">
            {person.reviews.map((review) => (
              <li key={review.id}>
                <strong>{review.rating}/5</strong> {review.review_text}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

export default function BookingDetailPage() {
  const { id } = useParams()
  // `id` says which booking this is, so an old one is never shown under a new address.
  const [data, setData] = useState(null)
  // null, 'accept' or 'decline': the answer waiting to be confirmed.
  const [confirming, setConfirming] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

  useEffect(() => {
    let active = true

    Promise.all([getBooking(id), getCurrentUser()]).then(
      ([booking, user]) => {
        if (active) setData({ id, booking, isHelper: user?.role === 'helper' })
      },
      (problem) => {
        if (active) setData({ id, error: problem.message })
      },
    )

    return () => {
      active = false
    }
  }, [id])

  async function handleDecision() {
    const decision = DECISIONS[confirming]
    setBusy(true)
    setMessage(null)
    try {
      const booking = await decision.send(id)
      setData((current) => ({ ...current, booking }))
      setMessage({ type: 'success', text: decision.done })
    } catch (problem) {
      setMessage({ type: 'error', text: problem.message })
    } finally {
      setConfirming(null)
      setBusy(false)
    }
  }

  const back = (
    <Link to="/bookings">
      <i className="fa-solid fa-arrow-left" aria-hidden="true" /> My bookings
    </Link>
  )

  if (data?.id !== id) return <p>Loading the booking…</p>
  if (data.error) {
    return (
      <section className="bookings-page">
        {back}
        <p role="alert">{data.error}</p>
      </section>
    )
  }

  const { booking, isHelper } = data
  const { pet } = booking

  return (
    <section className="bookings-page">
      {back}
      <div className="booking-title">
        <h1>
          {booking.service_type} for {pet.name}
        </h1>
        <BookingStatus status={booking.status} />
      </div>

      {message && (
        <p
          className={`pets-message pets-message-${message.type}`}
          role={message.type === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      )}

      <section className="booking-section">
        <h2>Details</h2>
        <dl className="booking-facts">
          <dt>When</dt>
          <dd>{formatPeriod(booking.starts_at, booking.ends_at)}</dd>
          <dt>Service</dt>
          <dd>{booking.service_description}</dd>
          <dt>Price</dt>
          <dd>
            {booking.total_price} EUR ({booking.agreed_rate} EUR per {booking.agreed_rate_unit})
          </dd>
          <dt>Handover address</dt>
          <dd>
            {booking.street} {booking.house_number}, {booking.postal_code} {booking.city}
          </dd>
          {booking.request_message && (
            <>
              <dt>Message from the owner</dt>
              <dd>{booking.request_message}</dd>
            </>
          )}
        </dl>
      </section>

      <section className="booking-section">
        <h2>Pet</h2>
        <p>
          <strong>{pet.name}</strong> · {pet.species}
          {pet.breed ? ` · ${pet.breed}` : ''}
        </p>
        {booking.pet_care_notes && <p>{booking.pet_care_notes}</p>}
      </section>

      <Person title={isHelper ? 'Owner' : 'Helper'} person={isHelper ? booking.owner : booking.helper} />

      {isHelper && booking.status === 'requested' && (
        <div className="pet-actions" role="group" aria-label="Answer the request">
          {confirming ? (
            <>
              <span>{DECISIONS[confirming].question}</span>
              <button
                type="button"
                className={`pets-button ${confirming === 'accept' ? 'pets-button-primary' : 'pets-button-danger'}`}
                onClick={handleDecision}
                disabled={busy}
              >
                {busy ? 'Saving…' : DECISIONS[confirming].confirm}
              </button>
              <button type="button" className="pets-button" onClick={() => setConfirming(null)} disabled={busy}>
                Go back
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="pets-button pets-button-primary"
                onClick={() => setConfirming('accept')}
              >
                Accept
              </button>
              <button type="button" className="pets-button" onClick={() => setConfirming('decline')}>
                Decline
              </button>
            </>
          )}
        </div>
      )}
    </section>
  )
}
