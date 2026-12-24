import './BookingStatus.css'

const LABELS = {
  requested: 'Requested',
  accepted: 'Accepted',
  declined: 'Declined',
  in_progress: 'In progress',
  completed: 'Completed',
}

export default function BookingStatus({ status }) {
  return <span className={`booking-status booking-status-${status}`}>{LABELS[status] ?? status}</span>
}
