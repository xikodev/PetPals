BEGIN;

ALTER TABLE users ADD COLUMN deleted_at TIMESTAMPTZ;

-- Serialize account-owned writes with deletion, including requests whose session
-- was loaded before deletion committed. Keep historical rows readable.
CREATE FUNCTION require_active_account() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    account_id INTEGER;
    account_deleted_at TIMESTAMPTZ;
BEGIN
    IF TG_TABLE_NAME = 'pets' THEN account_id := NEW.owner_id;
    ELSIF TG_TABLE_NAME = 'service_listings' THEN account_id := NEW.helper_id;
    ELSIF TG_TABLE_NAME = 'admin_actions' THEN account_id := NEW.admin_id;
    ELSE account_id := NEW.user_id;
    END IF;
    IF account_id IS NULL THEN RETURN NEW; END IF;
    SELECT deleted_at INTO account_deleted_at FROM users WHERE id = account_id FOR SHARE;
    IF NOT FOUND OR account_deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'Account is unavailable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER pets_active_account BEFORE INSERT OR UPDATE ON pets
    FOR EACH ROW EXECUTE FUNCTION require_active_account();
CREATE TRIGGER listings_active_account BEFORE INSERT OR UPDATE ON service_listings
    FOR EACH ROW EXECUTE FUNCTION require_active_account();
CREATE TRIGGER sessions_active_account BEFORE INSERT OR UPDATE ON auth_sessions
    FOR EACH ROW EXECUTE FUNCTION require_active_account();

CREATE TRIGGER actions_active_administrator BEFORE INSERT ON admin_actions
    FOR EACH ROW EXECUTE FUNCTION require_active_account();

COMMIT;
