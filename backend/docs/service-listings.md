# Service listings CRUD (F-011)

Uses `service_listings` and `service_types` from migration 001. No additional
migration is required for listing CRUD. This API manages listing details and publication.
Availability and blocked-period endpoints are documented in
[Listing availability](listing-availability.md). The calendar UI and full
location/date/price search are separate work.

## Endpoints

| Method | Path | Access / response |
| --- | --- | --- |
| GET | `/api/listings/types` | Public; `{ "service_types": [{ "id": 1, "name": "sitting" }] }` (active types only). |
| GET | `/api/listings?limit=50&offset=0` | Public; `{ "listings": [...], "limit": 50, "offset": 0 }`. |
| GET | `/api/listings/mine` | Helper session; `{ "listings": [...] }`, including own drafts and removed listings. |
| POST | `/api/listings` | Helper session + CSRF; 201 `{ "listing": {...} }`. |
| PATCH | `/api/listings/:id` | Owning helper + CSRF; 200 `{ "listing": {...} }`. |
| DELETE | `/api/listings/:id` | Owning helper + CSRF; 204, no body. |

Public browse returns only published listings of approved, unsuspended helpers
with active service types. Verification is read from the database for every
request: a name change that resets approval immediately hides the listing.
Pending and rejected helpers can still create, edit and publish their own
listings; publication does not bypass the public visibility filter.

Public results are ordered by descending listing ID. `limit` is an integer
1–100 (default 50); `offset` is an integer 0–2147483647 (default 0).
Unknown/repeated public query parameters are rejected. `/mine` always uses
the authenticated helper ID, never a caller-provided ownership filter.
All responses use `Cache-Control: no-store`.

## Create and edit

Example JSON body (obtain the service type ID from `/api/listings/types`):

```json
{
  "service_type_id": 1,
  "description": "Dog sitting with regular walks.",
  "rate": "15.00",
  "rate_unit": "hour",
  "photo_url": "https://example.com/listing.jpg",
  "latitude": 45.815,
  "longitude": 15.9819,
  "status": "draft"
}
```

All details except `status` are required on creation, including for drafts.
`status` defaults to `draft`; creation also accepts `published`. PATCH accepts
one or more fields and preserves omitted fields. Unknown fields (including
`helper_id` and `id`) are rejected. IDs are positive PostgreSQL integers up to
2147483647; `service_type_id` must be a JSON integer referencing an active type.

- Description: trimmed string, 1–5000 characters.
- Rate: number or decimal string, 0–99999999.99, at most two decimal places;
  negative values, exponent-form strings and nonnumeric values are rejected.
- Rate unit: `hour` or `day`.
- Location: finite JSON numbers; latitude −90 to 90, longitude −180 to 180.
  Zero is valid. PostgreSQL stores coordinates to six decimal places.
- Photo: an HTTPS `photo_url` up to 2048 characters without URL credentials,
  or `photo_data` containing a JPEG/PNG/WebP data URL. Supply only one field.
  A data URL in `photo_url` is also supported. Raster uploads reuse
  `users.photo.js`: image validation, metadata removal, resize to 384×384 and
  JPEG re-encoding. Null photos are rejected. Remote URLs are stored, not fetched.
- Status: PATCH accepts `draft`, `published`, or `removed`. Removal is terminal:
  removed listings cannot be edited or republished through this API.

Writes require a session cookie, matching configured `Origin`, and
`X-CSRF-Token` from `/api/auth/me`. POST/PATCH require JSON; the body limit is
512 KiB. Responses contain `id`, `helper_id`, `service_type_id`, `description`,
`rate`, `rate_unit`, `photo_url`, `latitude`, `longitude`, and `status`.
PostgreSQL numeric fields (`rate`, `latitude`, `longitude`) are returned as
strings by the default `pg` parser.

DELETE sets `status` to `removed`, preserving booking and availability
references. Repeating DELETE on an owned removed listing returns 204.

## Errors

- 400: invalid fields, location, ID, pagination, JSON or inactive/unknown type
  on creation.
- 401: management request without a signed-in user.
- 403: management request by a non-helper, or invalid CSRF token/Origin.
- 404: update/delete target not owned by the session helper or absent; PATCH
  also returns 404 for a removed listing or an inactive/unknown replacement type.
- 413: request exceeds body limit.
- 503: database or unexpected failure, with no private database details.

## Tests

Run `npm test` from `backend/`, or `node --test test/listings.test.js` for this
feature. Tests cover CRUD, ownership, authentication, CSRF, unverified helper
visibility, soft deletion, location/money/type validation, photo processing,
and SQL ownership and visibility predicates. HTTP tests use repository doubles;
SQL tests inspect queries. They do not connect to production or validate SQL
against a live PostgreSQL server.
