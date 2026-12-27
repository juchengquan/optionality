-- Sent-once marker for the notice that a holding reached its Target (#578, ADR 0011), beside
-- `manage_notified_at`: UTC, or null while nothing has been said.
--
-- Null for every row that already exists, and on purpose: a holding at its Target when this arrives gets
-- its one message at the first sweep of a regular session (the owner's decision).
ALTER TABLE positions ADD COLUMN target_notified_at DATETIME;
