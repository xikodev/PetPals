// MOCK until the backend has a booking API. The bookings below are invented and
// changes are kept in memory only. Field names follow the `bookings` table.

function daysFromNow(days, hour) {
  const date = new Date()
  date.setDate(date.getDate() + days)
  date.setHours(hour, 0, 0, 0)
  return date.toISOString()
}

const owner = {
  first_name: 'Ana',
  last_name: 'Example',
  photo_url: null,
  average_rating: 4.5,
  reviews: [
    { id: 1, rating: 5, review_text: 'Clear instructions and a lovely dog.' },
    { id: 2, rating: 4, review_text: 'Everything went well, pickup was a bit late.' },
  ],
}
const helper = { first_name: 'Luka', last_name: 'Example', photo_url: null, average_rating: null, reviews: [] }
const pet = { name: 'Rex', species: 'Dog', breed: 'Labrador', photo_url: null }
const address = { street: 'Example street', house_number: '1', postal_code: '10000', city: 'Zagreb', country_code: 'HR' }
const common = { owner, helper, pet, ...address, agreed_rate_unit: 'hour' }

let bookings = [
  {
    ...common,
    id: 3,
    status: 'requested',
    service_type: 'walking',
    service_description: 'Morning walks.',
    starts_at: daysFromNow(5, 9),
    ends_at: daysFromNow(5, 11),
    agreed_rate: '8.50',
    total_price: '17.00',
    request_message: 'Rex is friendly but pulls on the leash.',
    pet_care_notes: 'Allergic to chicken.',
  },
  {
    ...common,
    id: 2,
    status: 'accepted',
    service_type: 'sitting',
    service_description: 'Dog sitting at your home.',
    starts_at: daysFromNow(10, 8),
    ends_at: daysFromNow(12, 18),
    agreed_rate: '40.00',
    agreed_rate_unit: 'day',
    total_price: '120.00',
    request_message: null,
    pet_care_notes: null,
  },
  {
    ...common,
    id: 1,
    status: 'completed',
    service_type: 'feeding',
    service_description: 'Feeding while you are away.',
    starts_at: daysFromNow(-20, 17),
    ends_at: daysFromNow(-20, 18),
    agreed_rate: '10.00',
    total_price: '10.00',
    request_message: null,
    pet_care_notes: null,
  },
]

function findBooking(id) {
  const booking = bookings.find((item) => item.id === Number(id))
  if (!booking) throw new Error('Booking not found.')
  return booking
}

function decide(id, status) {
  if (findBooking(id).status !== 'requested') throw new Error('This request has already been answered.')
  bookings = bookings.map((item) => (item.id === Number(id) ? { ...item, status } : item))
  return findBooking(id)
}

// Bookings of the signed-in owner or helper, newest request first.
export async function getMyBookings() {
  return bookings
}

export async function getBooking(id) {
  return findBooking(id)
}

// Helper only. Both return the updated booking.
export async function acceptBooking(id) {
  return decide(id, 'accepted')
}

export async function declineBooking(id) {
  return decide(id, 'declined')
}
