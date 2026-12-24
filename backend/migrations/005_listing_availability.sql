-- 004 is reserved by the open account-deletion PR. Apply after 001–003.
-- Existing same-kind overlaps must be resolved before applying; no data is deleted.
BEGIN;

ALTER TABLE listing_availability
    ADD CONSTRAINT availability_no_same_kind_overlap EXCLUDE USING gist (
        listing_id WITH =,
        kind WITH =,
        tstzrange(starts_at, ends_at, '[)') WITH &&
    );

COMMIT;
