-- MA task lease fencing and recovery
-- A unique token fences stale invocations after a task lease is reclaimed.
ALTER TABLE tasks ADD COLUMN lease_token TEXT;
