import { useEffect, useState } from 'react'
import { createListing, getMyListings, getServiceTypes } from '../api/listings.js'
import ListingForm from '../components/ListingForm.jsx'
// The form, buttons and messages share their styles with My pets.
import './MyPetsPage.css'
import './MyListingsPage.css'

const STATUS_LABELS = {
  draft: 'Draft',
  published: 'Published',
  removed: 'Removed',
}

export default function MyListingsPage() {
  const [status, setStatus] = useState('loading')
  const [listings, setListings] = useState([])
  const [serviceTypes, setServiceTypes] = useState([])
  const [adding, setAdding] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const [data, types] = await Promise.all([getMyListings(), getServiceTypes()])
        if (!active) return
        setListings(data)
        setServiceTypes(types)
        setStatus('ready')
      } catch {
        if (active) setStatus('error')
      }
    }

    load()
    return () => {
      active = false
    }
  }, [])

  // Errors are not caught here, so that the form can show them and stay open.
  async function handleCreate(values) {
    const created = await createListing(values)
    setListings((current) => [created, ...current])
    setAdding(false)
    setMessage('Your listing was saved as a draft.')
  }

  if (status === 'loading') return <p>Loading your listings…</p>
  if (status === 'error') {
    return <p role="alert">Could not load your listings. Please try again later.</p>
  }

  // A listing stores only the type ID. Inactive types are missing from the list.
  function serviceName(typeId) {
    return serviceTypes.find((type) => type.id === typeId)?.name ?? 'Other service'
  }

  return (
    <section className="listings-page">
      <div className="pets-header">
        <h1>My listings</h1>
        {!adding && (
          <button
            type="button"
            className="pets-button pets-button-primary"
            onClick={() => {
              setMessage('')
              setAdding(true)
            }}
          >
            <i className="fa-solid fa-plus" aria-hidden="true" /> Add listing
          </button>
        )}
      </div>

      {message && (
        <p className="pets-message pets-message-success" role="status">
          {message}
        </p>
      )}

      {adding && (
        <ListingForm
          serviceTypes={serviceTypes}
          onSave={handleCreate}
          onCancel={() => setAdding(false)}
        />
      )}

      {listings.length === 0 ? (
        !adding && <p className="listings-empty">You have no listings yet.</p>
      ) : (
        <ul className="listings-list">
          {listings.map((listing) => (
            <li key={listing.id} className="listing-card">
              <h2>{serviceName(listing.service_type_id)}</h2>
              <p>{listing.description}</p>
              <p className="listing-meta">
                {listing.rate} per {listing.rate_unit} ·{' '}
                {STATUS_LABELS[listing.status] ?? listing.status}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
