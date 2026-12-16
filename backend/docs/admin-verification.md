# Admin profile verification (F-014)

Apply `migrations/003_admin_verification.sql` after migrations 001 and 002,
using the project's normal PostgreSQL migration process, before using these
endpoints. It extends the existing `admin_actions` action constraint to allow
`verification_approval` and `verification_rejection`; no user columns change.

All endpoints require an authenticated `administrator` session. Anonymous
requests return 401; owners and helpers receive 403, including on the pending
list. Responses use `Cache-Control: no-store`.

## Pending profiles

`GET /api/admin/verifications?limit=50&offset=0`

Returns `{ "profiles": [...], "limit": 50, "offset": 0 }`. Only pending owners
and helpers are included, ordered by `created_at`, then `id` (oldest first).
`limit` defaults to 50 and accepts 1–100; `offset` defaults to 0 and accepts
0–2147483647. Unknown or repeated query parameters are rejected with 400.
An empty queue returns an empty array. Offset pagination reflects the current
queue; refresh from offset 0 after reviewing profiles.

Each profile contains `id`, `first_name`, `last_name`, `email`, `photo_url`,
`role`, `verification_status`, `reviewed_by`, `reviewed_at`, and `created_at`.
Google subjects, session data and calendar credentials are never selected.

## Approve or reject

- `POST /api/admin/verifications/:id/approve` — JSON `{}` or
  `{ "reason": "Profile checked." }`.
- `POST /api/admin/verifications/:id/reject` — JSON
  `{ "reason": "Please correct your profile name." }`.

Send `Content-Type: application/json`, the configured same-origin `Origin`,
and `X-CSRF-Token` from `GET /api/auth/me`, with the session cookie. Missing or
incorrect Origin/token returns 403. The body limit is 16 KiB (413 if exceeded).
IDs must be positive PostgreSQL integers (maximum 2147483647).

Only `reason` is accepted in the JSON object. If supplied, it must be a string
with 1–1000 characters after trimming. Rejection requires a reason; approval
without one records `Profile approved.`. Malformed JSON, invalid IDs or fields
return 400. The reviewer and timestamp are set by the server, never the caller.

Success returns 200 with `{ "profile": { ... } }`, using the same profile fields
as the queue. `verification_status` becomes `approved` or `rejected`,
`reviewed_by` is the administrator's session user ID, and `reviewed_at` is the
database transaction timestamp.

The repository locks the target user and commits the status update and
`admin_actions` insertion in one transaction. The audit entry records
`admin_id`, `user_id`, `action`, `reason`, and its default `created_at` timestamp.
An audit insertion failure rolls back the status change. Concurrent reviews
serialize: once a profile is reviewed, another review receives 409 and creates
no additional audit entry. Unknown users and administrator targets return 404.
Already approved or rejected profiles return 409. Database failures return a
safe 503 response without database details.

## User-visible status and subsequent name changes

The existing `GET /api/auth/me` and `GET /api/users/me` expose
`verification_status`, including `rejected`. Rejected users retain access to
their profile. Audit reasons are not exposed through these user endpoints.
The existing `PATCH /api/users/me` resets an owner/helper to `pending` and
clears `reviewed_by` and `reviewed_at` when either name changes. This makes the
profile eligible for review again; previous audit entries remain intact.

## Verification

Run `npm test` from `backend/`. `test/admin-verification.test.js` exercises
HTTP routes and the real repository against a transactional database double:
queue filtering/pagination, 401/403 access, approval, rejection, reviewer/time,
CSRF/Origin, invalid input, repeated reviews and rollback on audit failure.
Existing profile/settings tests cover rejected-user profile access and the
name-change reset query. These tests do not apply migrations or validate
PostgreSQL locking against a live server.
