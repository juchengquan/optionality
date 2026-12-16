-- A contract or a spread may carry several rules on one field: an entry signal and a stop, a watch
-- rule kept beside a holding's own (#501, ADR 0032).
--
-- `uq_monitor_code_field` allowed one rule per (code, field), which is why recording a watched
-- spread as held DELETED its watch rules to make the holding's (#322). Its place is taken by
-- `uq_monitor_rule`, over everything that makes two rules the same rule — code, field, direction,
-- compare and threshold — the backstop to every door's own refusal of an exact copy, which would
-- send every alarm twice. A rule is identified by its id.
--
-- Recreated rather than ALTERed: SQLite cannot drop a table-level UNIQUE. Every column keeps its
-- name, type and order (schema.sql's, and the live file's) and every row is copied as it stands.
-- `monitor_positions` REFERENCES this table, and the migration runs inside a transaction with
-- foreign keys on, where they cannot be turned off and a dropped parent's deferred violations
-- outlive the rename that would answer them (measured). So the links are set aside in a TEMP
-- table, which never reaches the file, and put back once the table is whole again; the foreign
-- key then checks every one of them on the way in.
CREATE TEMP TABLE monitor_positions_kept AS SELECT monitor_id, position_id FROM monitor_positions;
DELETE FROM monitor_positions;

CREATE TABLE monitors_next (
	id VARCHAR(32) NOT NULL,
	code VARCHAR(50) NOT NULL,
	strike_date VARCHAR(10) NOT NULL,
	option_type VARCHAR(4) NOT NULL,
	strike FLOAT NOT NULL,
	field VARCHAR(50) NOT NULL,
	threshold FLOAT NOT NULL,
	direction VARCHAR(5) DEFAULT 'above' NOT NULL,
	compare VARCHAR(6) DEFAULT 'abs' NOT NULL,
	legs JSON,
	scope VARCHAR(10),
	enabled BOOLEAN NOT NULL,
	disabled_reason VARCHAR(20),
	triggered BOOLEAN NOT NULL,
	last_value FLOAT,
	last_checked_at DATETIME,
	last_alarm_at DATETIME,
	created_at DATETIME NOT NULL,
	PRIMARY KEY (id),
	CONSTRAINT uq_monitor_rule UNIQUE (code, field, direction, compare, threshold)
);

INSERT INTO monitors_next
	(id, code, strike_date, option_type, strike, field, threshold, direction, compare, legs, scope,
	 enabled, disabled_reason, triggered, last_value, last_checked_at, last_alarm_at, created_at)
SELECT id, code, strike_date, option_type, strike, field, threshold, direction, compare, legs, scope,
	enabled, disabled_reason, triggered, last_value, last_checked_at, last_alarm_at, created_at
FROM monitors;

DROP TABLE monitors;

ALTER TABLE monitors_next RENAME TO monitors;

CREATE INDEX ix_monitors_code ON monitors (code);

INSERT INTO monitor_positions (monitor_id, position_id)
SELECT monitor_id, position_id FROM monitor_positions_kept;

DROP TABLE monitor_positions_kept;
