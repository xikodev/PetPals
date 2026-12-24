# Listing availability and blocked dates (F-012)

Availability is stored in PetPals independently of Google Calendar. This change
implements the backend only; booking creation/acceptance and the calendar UI
are separate tasks.

## Migration and deployment

Apply `migrations/005_listing_availability.sql` once before deploying the new
backend. Migration 001 creates the table and `btree_gist`; 002 and 003 are the
existing application migrations. Number 004 is reserved by open PR #39 (account
deletion), and is not required by 005. Do not rerun migration 001 on an existing
application database.

Migration 005 adds a PostgreSQL exclusion constraint preventing overlapping
periods with the same listing and kind, including concurrent/direct SQL writes.
It takes a table lock. Existing conflicts cause the migration to fail and roll
back without removing records. Check existing data first:

```sql
SELECT a.id AS first_id, b.id AS second_id, a.listing_id, a.kind
FROM listing_availability a
JOIN listing_availability b ON a.listing_id = b.listing_id
  AND a.kind = b.kind AND a.id < b.id
  AND a.starts_at < b.ends_at AND b.starts_at < a.ends_at;
```

Resolve any reported conflicts with the listing owner before applying. Using
the backend's existing `.env`/Render database settings, run from `backend/`:

```bash
node <<'NODE'
const { readFileSync } = require('node:fs');
const db = require('./src/db');
(async () => {
  try {
    await db.query(readFileSync('migrations/005_listing_availability.sql', 'utf8'));
    console.log('Applied migration 005.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await db.end();
  }
})();
NODE
```

If `DATABASE_URL` is already exported with the appropriate connection/SSL
options, the equivalent is:

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f migrations/005_listing_availability.sql
```

## Frontend contract

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/listings/:id/availability?from=...&to=...` | Read available/blocked periods and reserved intervals. |
| GET | `/api/listings/:id/availability/check?from=...&to=...` | Return `{ "available": true/false }` for that exact interval. |
| PUT | `/api/listings/:id/availability` | Replace the **entire** availability schedule atomically. |
| POST | `/api/listings/:id/availability` | Add one available/blocked period. |
| PUT | `/api/listings/:id/availability/:periodId` | Replace one period's fields. |
| DELETE | `/api/listings/:id/availability/:periodId` | Delete one period, including unblocking. |

Reads are public for listings meeting the existing public visibility rules:
published, approved unsuspended helper, active service category. An authenticated
helper can also read their own nonremoved listings, including drafts and
pending/rejected accounts. Other hidden, removed or missing listings return
404. Write access requires a helper session and ownership of a nonremoved
listing; pending/rejected helpers can prepare their schedules. All writes use
the existing matching `Origin`, session cookie and `X-CSRF-Token` protections.
Responses use `Cache-Control: no-store`.

Pass timestamps via `URLSearchParams`, particularly to encode `+` offsets.
Both `from` and `to` are required; unknown/repeated parameters are rejected.
Read windows must be positive and at most 366 days. Returned periods intersect
the requested range and retain their original endpoints (they are not clipped).

Example read response:

```json
{
  "availability": [
    { "id": 1, "listing_id": 5, "starts_at": "2027-01-10T08:00:00Z", "ends_at": "2027-01-10T16:00:00Z", "kind": "available" },
    { "id": 2, "listing_id": 5, "starts_at": "2027-01-10T11:00:00Z", "ends_at": "2027-01-10T12:00:00Z", "kind": "blocked" }
  ],
  "booked": [
    { "starts_at": "2027-01-10T13:00:00Z", "ends_at": "2027-01-10T14:00:00Z" }
  ]
}
```

`booked` contains intervals for this listing's `accepted`, `in_progress` and
`completed` reservations, matching the existing booking exclusion constraint.
Requested/declined bookings do not reserve time. No booking IDs, participants,
pets, messages or addresses are exposed. These are per-listing reservations;
cross-listing helper conflicts require a separate booking policy.

Whole-schedule PUT body:

```json
{
  "periods": [
    { "starts_at": "2027-01-10T00:00:00+01:00", "ends_at": "2027-01-11T00:00:00+01:00", "kind": "available" },
    { "starts_at": "2027-01-10T12:00:00+01:00", "ends_at": "2027-01-10T13:00:00+01:00", "kind": "blocked" }
  ]
}
```

Returns 200 with `{ "availability": [...] }`. Up to 500 periods and a 128 KiB
body are accepted. `{ "periods": [] }` explicitly clears the entire schedule.
Omitted periods are deleted, including those outside the currently displayed
month. Do **not** submit only a loaded month to this endpoint. For a month-only
editor, use the individual-period endpoints instead. Replacement generates new
period IDs; reload/update client state from the response. Concurrent complete
saves serialize; the last successful save replaces the previous schedule.

Individual POST/PUT take one object containing exactly `starts_at`, `ends_at`
and `kind`. POST returns 201 and PUT returns 200 with `{ "period": {...} }`.
Their body limit is 16 KiB. DELETE returns 204; missing or foreign periods return
404. Period IDs are scoped to both the listing and its owner.

## Time and availability rules

- Supports both hours and whole days. Dates alone are rejected; send ISO 8601
  timestamps with seconds, optional millisecond precision, and explicit `Z` or
  `±HH:MM` offsets. Invalid calendar dates and nonpositive intervals are rejected.
- For whole days, send local midnight to the next local midnight, end exclusive.
  Calculate each offset in the intended timezone, such as `Europe/Zagreb`;
  daylight-saving days may have 23 or 25 hours. The database stores instants,
  not a timezone preference or recurrence rule.
- No available record means unavailable. The entire requested interval must be
  covered by available periods; adjacent periods may provide continuous coverage.
- Blocked periods and reserved intervals override availability. A block can
  overlap an available window or exist outside it. Deleting a block only makes
  time selectable if availability exists and no reservation still occupies it.
- Same-kind periods must not overlap. Adjacent `[start, end)` intervals are
  allowed; an interval ending at 10:00 does not conflict with one starting then.
- Schedule edits do not change existing bookings. `booked` remains authoritative
  even after all availability records are cleared.

## Booking integration boundary

`isIntervalAvailable` is reusable interval logic. Combine available/blocked rows
with occupied booking intervals mapped to `kind: 'blocked'`, as the check route
does. The check endpoint is advisory and does not reserve anything. It does not
validate past dates, account booking eligibility, pet ownership or booking state.

Future booking creation/acceptance must lock the same `service_listings` row
with `FOR UPDATE`, re-read availability and reservations using that transaction's
client, check eligibility and dates, and write the booking before committing.
Do not check through this HTTP endpoint and then insert separately. Availability
mutations already take that row lock; the booking table additionally has its
existing exclusion constraint. Booking endpoints are not implemented here.

## Errors and tests

400: invalid JSON, IDs, periods or range; 401: unauthenticated write;
403: incorrect role/Origin/CSRF; 404: hidden/missing/foreign/removed target;
409: same-kind overlap; 413: oversized body; 503: unexpected database failure
(database details are not returned).

From `backend/`:

```bash
npm test
AVAILABILITY_INTEGRATION=1 node --test test/availability.integration.test.js
```

The normal suite covers HTTP behavior, validation, DST, gaps, boundaries,
ownership, CSRF, rollback handling and the availability check. The opt-in
integration test uses `TEST_DATABASE_URL` when supplied (include any required
SSL options in that URL), otherwise the existing backend database settings.
It creates an isolated random schema, applies migrations 001 and 005 there,
checks real SQL/constraints, concurrent writes, visibility and booking privacy,
and removes that schema afterwards. It requires schema creation permissions
and `btree_gist` already installed in `public`. It does not migrate or modify
application tables and does not test the PR #40 browser/Google login flow.
