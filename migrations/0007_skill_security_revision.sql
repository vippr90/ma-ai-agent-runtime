-- Add a monotonic generation to serialize reviewed restoration against concurrent security actions.
-- Existing rows start at generation 0; every quarantine/revoke/restore transition increments it.
ALTER TABLE skill_security_state
  ADD COLUMN revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0);
