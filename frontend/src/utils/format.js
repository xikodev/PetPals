const DATE = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

// The API sends times in UTC; these are shown in the time zone of the device.
export function formatPeriod(startsAt, endsAt) {
  const start = new Date(startsAt)
  const end = new Date(endsAt)
  const from = `${DATE.format(start)}, ${TIME.format(start)}`
  if (DATE.format(start) === DATE.format(end)) return `${from} – ${TIME.format(end)}`
  return `${from} – ${DATE.format(end)}, ${TIME.format(end)}`
}

export function fullName(person) {
  return `${person.first_name} ${person.last_name}`
}
