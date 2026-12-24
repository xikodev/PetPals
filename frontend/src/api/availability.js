// MOCK until the backend has an availability API. Data is kept in memory only,
// so it disappears when the page is reloaded.
// Dates are 'YYYY-MM-DD' strings. A day that is not listed is unavailable.

const availableDays = new Map() // listing ID -> Set of dates

// Returns the available and booked days from `from` to `to`, both included.
export async function getAvailability(listingId, from, to) {
  const days = [...(availableDays.get(listingId) ?? [])]
  return {
    available: days.filter((date) => date >= from && date <= to),
    booked: [],
  }
}

// Marks the given days as available (true) or unavailable (false).
export async function setAvailability(listingId, dates, available) {
  const days = new Set(availableDays.get(listingId))
  for (const date of dates) {
    if (available) days.add(date)
    else days.delete(date)
  }
  availableDays.set(listingId, days)
}
