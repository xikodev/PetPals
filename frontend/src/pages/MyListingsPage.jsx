import { useEffect, useState } from 'react'
import { createListing, deleteListing, getMyListings, getServiceTypes, updateListing } from '../api/listings.js'
import ListingForm from '../components/ListingForm.jsx'
// The form, cards, buttons and messages share their styles with My pets.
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
  // null = no form, 'add' = add form, or the ID of the listing being edited.
  const [editing, setEditing] = useState(null)
  const [confirmingId, setConfirmingId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(null)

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

  function replaceListing(updated) {
    setListings((current) => current.map((item) => (item.id === updated.id ? updated : item)))
  }

  function openForm(target) {
    setMessage(null)
    setConfirmingId(null)
    setEditing(target)
  }

  // Errors are not caught in these two, so that the form can show them and stay open.
  async function handleCreate(values) {
    const created = await createListing(values)
    setListings((current) => [created, ...current])
    setEditing(null)
    setMessage({ type: 'success', text: 'Your listing was saved as a draft.' })
  }

  async function handleEdit(id, values) {
    replaceListing(await updateListing(id, values))
    setEditing(null)
    setMessage({ type: 'success', text: 'Your changes were saved.' })
  }

  // For the card buttons, which have no form to show an error in.
  async function runAction(action, successText) {
    setBusy(true)
    setMessage(null)
    try {
      await action()
      setMessage({ type: 'success', text: successText })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setBusy(false)
    }
  }

  function handlePublish(listing) {
    const publish = listing.status === 'draft'
    return runAction(
      async () => replaceListing(await updateListing(listing.id, { status: publish ? 'published' : 'draft' })),
      publish
        ? 'Your listing is published. Pet owners can see it once your account is verified.'
        : 'Your listing is a draft again. Pet owners cannot see it.',
    )
  }

  function handleDelete(listing) {
    return runAction(async () => {
      await deleteListing(listing.id)
      replaceListing({ ...listing, status: 'removed' })
      setConfirmingId(null)
    }, 'Your listing was removed.')
  }

  if (status === 'loading') return <p>Loading your listings…</p>
  if (status === 'error') {
    return <p role="alert">Could not load your listings. Please try again later.</p>
  }

  // A listing stores only the type ID. Inactive types are missing from the list.
  function serviceName(typeId) {
    return serviceTypes.find((type) => type.id === typeId)?.name ?? 'Other service'
  }

  function renderActions(listing) {
    // Removal is final: the backend rejects every later change.
    if (listing.status === 'removed') return null

    if (confirmingId === listing.id) {
      return (
        <div className="pet-actions" role="group" aria-label="Confirm removing this listing">
          <span>Remove this listing? This cannot be undone.</span>
          <button type="button" className="pets-button pets-button-danger" onClick={() => handleDelete(listing)} disabled={busy}>
            Yes, remove
          </button>
          <button type="button" className="pets-button" onClick={() => setConfirmingId(null)} disabled={busy}>
            Keep
          </button>
        </div>
      )
    }

    return (
      <div className="pet-actions">
        <button type="button" className="pets-button" onClick={() => handlePublish(listing)} disabled={busy}>
          {listing.status === 'draft' ? 'Publish' : 'Unpublish'}
        </button>
        <button type="button" className="pets-button" onClick={() => openForm(listing.id)} disabled={busy}>
          Edit
        </button>
        <button
          type="button"
          className="pets-button"
          onClick={() => {
            openForm(null)
            setConfirmingId(listing.id)
          }}
          disabled={busy}
        >
          Delete
        </button>
      </div>
    )
  }

  return (
    <section className="listings-page">
      <div className="pets-header">
        <h1>My listings</h1>
        {editing === null && (
          <button type="button" className="pets-button pets-button-primary" onClick={() => openForm('add')} disabled={busy}>
            <i className="fa-solid fa-plus" aria-hidden="true" /> Add listing
          </button>
        )}
      </div>

      {message && (
        <p
          className={`pets-message pets-message-${message.type}`}
          role={message.type === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      )}

      {editing === 'add' && (
        <ListingForm serviceTypes={serviceTypes} onSave={handleCreate} onCancel={() => setEditing(null)} />
      )}

      {listings.length === 0 ? (
        editing === null && <p className="listings-empty">You have no listings yet.</p>
      ) : (
        <ul className="listings-list">
          {listings.map((listing) =>
            editing === listing.id ? (
              <li key={listing.id}>
                <ListingForm
                  listing={listing}
                  serviceTypes={serviceTypes}
                  onSave={(values) => handleEdit(listing.id, values)}
                  onCancel={() => setEditing(null)}
                />
              </li>
            ) : (
              <li key={listing.id} className={`pet-card listing-card listing-card-${listing.status}`}>
                <img className="pet-photo" src={listing.photo_url} alt="" loading="lazy" />
                <div className="pet-details">
                  <h2>{serviceName(listing.service_type_id)}</h2>
                  <p className="pet-meta">
                    {listing.rate} EUR per {listing.rate_unit} · {STATUS_LABELS[listing.status] ?? listing.status}
                  </p>
                  <p className="pet-notes">{listing.description}</p>
                  {renderActions(listing)}
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  )
}
