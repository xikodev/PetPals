BEGIN;

ALTER TABLE admin_actions DROP CONSTRAINT admin_actions_action_check;
ALTER TABLE admin_actions ADD CONSTRAINT admin_actions_action_check CHECK (
    action IN ('warning', 'suspension', 'listing_removal',
               'verification_approval', 'verification_rejection')
);

COMMIT;
