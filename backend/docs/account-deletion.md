# Account deletion

Account deletion is self-service for the authenticated user. It removes the
account's identifying fields and linked personal content while keeping
non-identifying booking history and foreign-key references. It is not an
administrator endpoint for deleting other users.

## Deployment

Apply `migrations/004_account_deletion.sql` once, after migrations 001–003,
**before deploying the new backend**. The migration adds `users.deleted_at`
and guards for account-owned writes. It does not delete any accounts itself.
No migration runs automatically at startup. Existing live accounts remain usable.

The guards prevent pet/listing updates, authenticated session creation/renewal,
and new administrator actions for a deleted account, including requests that
loaded a session before deletion. Authentication, profile lookup, verification
and listing visibility also exclude deleted accounts.

## Request

```http
DELETE /api/users/me
Content-Type: application/json
X-CSRF-Token: <token from GET /api/auth/me>
Origin: <configured AUTH_BASE_URL>

{"confirmation":"DELETE"}
```

Send the session cookie. Identity comes only from the session; extra JSON fields
are rejected and query parameters cannot target another user. Confirmation is
case-sensitive and the request body limit is 1 KiB.

| Status | Meaning |
| --- | --- |
| 204 | Account deleted; session cookie expired; no response body. |
| 400 | Missing/incorrect confirmation, extra fields or malformed JSON. |
| 401 | No valid authenticated session. |
| 403 | Incorrect Origin or CSRF token. |
| 404 | Account already unavailable when the transaction begins. |
| 409 | Requested, accepted or in-progress booking exists, or this is the last administrator. |
| 413 | Body exceeds 1 KiB. |
| 503 | Cleanup failed; database changes roll back. |

Resolve unfinished bookings before deleting an account. Appoint another
administrator before deleting the final administrator account. A completed or
declined booking does not prevent deletion. These checks occur before cleanup.

## What changes

All cleanup is in one transaction. Account deletions serialize, and the account,
its listings and related bookings are locked while checking eligibility.

- Names become `Deleted User`; email and Google subject become random, unrelated
  placeholders. Profile photo, reviewer metadata, suspension, creator reference,
  calendar ID and calendar credential reference are cleared; `deleted_at` is set.
- All authenticated sessions and onboarding sessions for the old Google subject
  are removed. A later Google sign-in starts a new registration and cannot
  restore the former role, approval, pets, listings or history.
- Pet names/species are replaced, birth dates use a placeholder, and photos,
  breed and care notes are cleared. Rows remain for historical booking references.
- Owned listings become removed, with descriptions/photos and location scrubbed;
  their availability rows are deleted. Rates and service categories remain.
- Related booking addresses, coordinates, request messages, service-description
  snapshots and pet-care notes are cleared. Booking IDs, dates, status and
  monetary values remain for shared history.
- Messages in related bookings and messages sent by the deleted user are deleted.
  Related review text, dispute descriptions/resolutions and audit reasons are
  replaced with placeholders; ratings and structured history remain.
- The account's notifications and calendar-event records associated with the
  account or related bookings are deleted.

Structured foreign keys remain so history can display a deleted participant
without breaking other users' records. Anonymizing shared text also removes the
other participant's text in that booking, since it may identify the deleted user.
This does not delete the user's Google account, externally hosted photo files,
external calendar events, backups or logs. External credential storage and
calendar deletion need their own integration when those services are connected.
Unrelated users' free-text content cannot reliably be attributed to this account
and is outside this cleanup; this endpoint is not a blanket legal-compliance
claim for every data store.

## Frontend

My profile includes a Delete account section. The user must open confirmation
and type `DELETE`; Cancel clears confirmation without sending a request.
While deletion runs, delete, profile-save and logout actions are disabled.
Server errors stay visible on the profile. On success, the app goes to the login
page with a deletion confirmation and clears authenticated navigation by checking
the now-revoked session.

## Verification

Run `npm test` from `backend/` for the HTTP and unit tests. PostgreSQL integration
tests are opt-in and accept only a loopback test server. They do not read `.env`:

```bash
TEST_DATABASE_URL='postgresql://USER:PASSWORD@127.0.0.1:PORT/TEST_DATABASE' \
  node --test test/account-deletion.integration.test.js
```

The test account needs schema creation and `btree_gist` extension privileges.
Each test creates and drops its own schema. Tests exercise migrations, actual
cleanup, rollback after a forced failure, active-booking/last-admin conflicts,
and session creation racing deletion. Never point these tests at production.

Frontend checks: run `npm run lint` and `npm run build` in `frontend/`. In a test
browser account, verify cancel, incomplete confirmation, a 409 conflict, retry,
successful redirect, and rejection when revisiting a protected page. No real
account needs to be deleted to test the UI with mocked API responses.
