import { useEffect, useState } from 'react'
import { getAvailability, setAvailability } from '../api/availability.js'
import './AvailabilityCalendar.css'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MONTH_NAME = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' })
const DAY_NAME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' })
const LABELS = { available: 'Available', unavailable: 'Unavailable', booked: 'Booked', past: 'Past' }

// Local date as 'YYYY-MM-DD'. toISOString() would use UTC and could give the day before.
function toKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

// Weeks of a month, Monday first. Cells outside the month are null.
function getWeeks(year, month) {
  const cells = Array((new Date(year, month, 1).getDay() + 6) % 7).fill(null)
  const dayCount = new Date(year, month + 1, 0).getDate()
  for (let day = 1; day <= dayCount; day += 1) cells.push(new Date(year, month, day))
  while (cells.length % 7 !== 0) cells.push(null)

  const weeks = []
  for (let start = 0; start < cells.length; start += 7) weeks.push(cells.slice(start, start + 7))
  return weeks
}

// Returns a copy of the month data with some days switched on or off.
function withDays(data, dates, available) {
  const days = new Set(data.available)
  for (const date of dates) {
    if (available) days.add(date)
    else days.delete(date)
  }
  return { ...data, available: days }
}

// Availability of one listing, month by month. With `editable` the helper can click
// days to change them; without it (pet owner) the calendar is read-only.
export default function AvailabilityCalendar({ listingId, editable = false }) {
  const today = new Date()
  const [visible, setVisible] = useState({ year: today.getFullYear(), month: today.getMonth() })
  // The loaded month. `key` says which one, so an older month is never shown as the current one.
  const [data, setData] = useState(null)
  const [saveError, setSaveError] = useState('')

  const { year, month } = visible
  const firstDay = new Date(year, month, 1)
  const key = `${listingId}/${year}/${month}`
  const loaded = data?.key === key ? data : null
  const todayKey = toKey(today)
  const isCurrentMonth = year === today.getFullYear() && month === today.getMonth()

  useEffect(() => {
    let active = true

    getAvailability(listingId, toKey(new Date(year, month, 1)), toKey(new Date(year, month + 1, 0))).then(
      (result) => {
        if (active) setData({ key, available: new Set(result.available), booked: new Set(result.booked) })
      },
      () => {
        if (active) setData({ key, failed: true })
      },
    )

    return () => {
      active = false
    }
  }, [listingId, year, month, key])

  function changeMonth(step) {
    // Date moves over the end of the year by itself: month 12 is January of the next year.
    const next = new Date(year, month + step, 1)
    setVisible({ year: next.getFullYear(), month: next.getMonth() })
    setSaveError('')
  }

  function statusOf(date) {
    const dateKey = toKey(date)
    if (loaded.booked.has(dateKey)) return 'booked'
    if (dateKey < todayKey) return 'past'
    return loaded.available.has(dateKey) ? 'available' : 'unavailable'
  }

  // Shows the change at once and takes it back if saving fails.
  async function changeDays(dates, available) {
    const apply = (value) => setData((current) => (current?.key === key ? withDays(current, dates, value) : current))
    setSaveError('')
    apply(available)
    try {
      await setAvailability(listingId, dates, available)
    } catch {
      apply(!available)
      setSaveError('Could not save your availability. Please try again.')
    }
  }

  function renderDay(date) {
    const status = statusOf(date)
    const className = `calendar-day calendar-day-${status}`
    const current = toKey(date) === todayKey ? 'date' : undefined

    if (editable && (status === 'available' || status === 'unavailable')) {
      return (
        <button
          type="button"
          className={className}
          aria-current={current}
          aria-label={`${DAY_NAME.format(date)}, ${LABELS[status].toLowerCase()}`}
          onClick={() => changeDays([toKey(date)], status === 'unavailable')}
        >
          {date.getDate()}
        </button>
      )
    }
    return (
      <span className={className} aria-current={current}>
        {date.getDate()}
        <span className="calendar-hidden">, {LABELS[status].toLowerCase()}</span>
      </span>
    )
  }

  function renderMonth() {
    if (!loaded) return <p role="status">Loading availability…</p>
    if (loaded.failed) return <p role="alert">Could not load the availability. Please try again later.</p>

    const weeks = getWeeks(year, month)
    const unavailable = weeks.flat().filter((date) => date && statusOf(date) === 'unavailable').map(toKey)

    return (
      <>
        <table className="calendar-grid">
          <thead>
            <tr>
              {WEEKDAYS.map((name) => (
                <th key={name} scope="col">{name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week, row) => (
              <tr key={row}>
                {week.map((date, column) => (
                  <td key={column}>{date && renderDay(date)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>

        <ul className="calendar-legend">
          {['available', 'unavailable', 'booked'].map((status) => (
            <li key={status}>
              <span className={`calendar-swatch calendar-day-${status}`} aria-hidden="true" /> {LABELS[status]}
            </li>
          ))}
        </ul>

        {editable && (
          <div className="calendar-edit">
            <p>Click a day to switch it between available and unavailable.</p>
            <button
              type="button"
              className="calendar-button"
              onClick={() => changeDays(unavailable, true)}
              disabled={unavailable.length === 0}
            >
              Make the whole month available
            </button>
          </div>
        )}
      </>
    )
  }

  return (
    <section className="calendar" aria-label="Availability">
      <div className="calendar-header">
        <button
          type="button"
          className="calendar-button"
          aria-label="Previous month"
          onClick={() => changeMonth(-1)}
          disabled={isCurrentMonth}
        >
          <i className="fa-solid fa-chevron-left" aria-hidden="true" />
        </button>
        <h3 aria-live="polite">{MONTH_NAME.format(firstDay)}</h3>
        <button type="button" className="calendar-button" aria-label="Next month" onClick={() => changeMonth(1)}>
          <i className="fa-solid fa-chevron-right" aria-hidden="true" />
        </button>
      </div>

      {renderMonth()}
      {saveError && <p className="calendar-error" role="alert">{saveError}</p>}
    </section>
  )
}
