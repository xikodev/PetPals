import { useRef, useState } from 'react'
import { prepareProfilePhoto } from '../api/photo.js'
import LocationMap from './LocationMap.jsx'

const MAX_DESCRIPTION_LENGTH = 5000
// The backend accepts at most 8 digits before and 2 after the decimal point.
const RATE_PATTERN = /^(0|[1-9]\d{0,7})(\.\d{1,2})?$/

function isCoordinate(text, max) {
  return text !== '' && Math.abs(Number(text)) <= max
}

// Form for adding or editing a listing (`listing` is the saved one, omit it when adding).
// `onSave(values)` must return a promise: the form stays open and shows the error
// if it rejects, so nothing typed is lost.
export default function ListingForm({ listing, serviceTypes, onSave, onCancel }) {
  // If the saved type is no longer active, the helper has to choose a new one.
  const [typeId, setTypeId] = useState(
    serviceTypes.some((type) => type.id === listing?.service_type_id) ? String(listing.service_type_id) : '',
  )
  const [description, setDescription] = useState(listing?.description ?? '')
  const [rate, setRate] = useState(String(listing?.rate ?? ''))
  const [rateUnit, setRateUnit] = useState(listing?.rate_unit ?? 'hour')
  // Set by a click on the map, or typed by hand when the map cannot be used.
  const [latitude, setLatitude] = useState(String(listing?.latitude ?? ''))
  const [longitude, setLongitude] = useState(String(listing?.longitude ?? ''))
  // Only a newly chosen photo; empty keeps the saved one.
  const [photo, setPhoto] = useState('')
  const [preparingPhoto, setPreparingPhoto] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const fileInput = useRef(null)

  const preview = photo || listing?.photo_url
  const busy = saving || preparingPhoto
  const hasLocation = isCoordinate(latitude, 90) && isCoordinate(longitude, 180)

  async function handlePhotoChange(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setPreparingPhoto(true)
    setError('')
    try {
      setPhoto(await prepareProfilePhoto(file))
    } catch (problem) {
      setError(problem.message)
    } finally {
      setPreparingPhoto(false)
    }
  }

  function findProblem() {
    if (!preview) return 'Add a photo for your listing.'
    if (!typeId) return 'Choose a service type.'
    if (!description.trim()) return 'Description is required.'
    if (!RATE_PATTERN.test(rate)) return 'Enter a rate of 0 or more with at most two decimal places.'
    if (!latitude && !longitude) return 'Choose a location on the map.'
    if (!isCoordinate(latitude, 90)) return 'Latitude must be between -90 and 90.'
    if (!isCoordinate(longitude, 180)) return 'Longitude must be between -180 and 180.'
    return ''
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (busy) return

    const problem = findProblem()
    setError(problem)
    if (problem) return

    setSaving(true)
    try {
      await onSave({
        // A select always gives a string, but the backend requires a number.
        service_type_id: Number(typeId),
        description: description.trim(),
        rate,
        rate_unit: rateUnit,
        latitude: Number(latitude),
        longitude: Number(longitude),
        ...(photo && { photo_data: photo }),
      })
    } catch (failure) {
      setError(failure.message)
      setSaving(false)
    }
  }

  return (
    <form className="pet-form listing-form" onSubmit={handleSubmit} noValidate>
      <h2>{listing ? 'Edit listing' : 'Add a listing'}</h2>

      <fieldset disabled={busy}>
        <div className="pet-photo-editor">
          <div className="pet-photo-preview">
            {preview ? (
              <img src={preview} alt="Selected listing" />
            ) : (
              <i className="fa-solid fa-paw" aria-hidden="true" />
            )}
          </div>
          <div className="pet-photo-controls">
            <button type="button" className="pets-button" onClick={() => fileInput.current.click()}>
              <i className="fa-solid fa-camera" aria-hidden="true" /> {preview ? 'Change photo' : 'Choose photo'}
            </button>
            {preparingPhoto && <p role="status">Preparing photo…</p>}
            <p className="pet-form-hint">A photo is required. JPEG, PNG or WebP, up to 5 MB.</p>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handlePhotoChange}
            aria-label="Choose listing photo"
            hidden
          />
        </div>

        <label>
          Service
          <select value={typeId} onChange={(event) => setTypeId(event.target.value)} required>
            <option value="">Select…</option>
            {serviceTypes.map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </select>
        </label>

        <label>
          Description
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            maxLength={MAX_DESCRIPTION_LENGTH}
            rows={4}
            placeholder="What you offer, your experience, which animals you accept…"
            required
          />
        </label>

        <div className="listing-form-row">
          <label>
            Rate (EUR)
            <input
              type="number"
              value={rate}
              onChange={(event) => setRate(event.target.value)}
              min="0"
              step="0.01"
              required
            />
          </label>
          <label>
            Charged per
            <select value={rateUnit} onChange={(event) => setRateUnit(event.target.value)}>
              <option value="hour">Hour</option>
              <option value="day">Day</option>
            </select>
          </label>
        </div>

        <div className="listing-form-location">
          <h3>Location</h3>
          <p>Click the map to place the pin. Pet owners will see it, so choose a nearby spot rather than your exact address.</p>
          <LocationMap
            latitude={hasLocation ? Number(latitude) : null}
            longitude={hasLocation ? Number(longitude) : null}
            onPick={(lat, lng) => {
              setLatitude(String(lat))
              setLongitude(String(lng))
            }}
          />
          <details>
            <summary>Enter coordinates instead</summary>
            <div className="listing-form-row">
              <label>
                Latitude
                <input
                  type="number"
                  value={latitude}
                  onChange={(event) => setLatitude(event.target.value)}
                  step="any"
                  placeholder="45.815"
                />
              </label>
              <label>
                Longitude
                <input
                  type="number"
                  value={longitude}
                  onChange={(event) => setLongitude(event.target.value)}
                  step="any"
                  placeholder="15.982"
                />
              </label>
            </div>
          </details>
        </div>
      </fieldset>

      {error && (
        <p className="pets-message pets-message-error" role="alert">
          {error}
        </p>
      )}

      <div className="pet-form-actions">
        <button type="submit" className="pets-button pets-button-primary" disabled={busy}>
          {saving ? 'Saving…' : listing ? 'Save changes' : 'Save draft'}
        </button>
        <button type="button" className="pets-button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  )
}
