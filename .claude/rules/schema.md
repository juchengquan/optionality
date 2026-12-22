---
paths:
  - "schema/**"
  - "backend/src/db/**"
  - "python-backend/src/optionality_backend/db/**"
  - "backend/tools/backup/**"
---

# The schema and its migrations

- **Schema change:** add a `.sql` file to
  `schema/migrations/` AND put the same shape in `schema/schema.sql`, then update
  `COLUMNS`, `NULLABLE`, the row interface and `SchemaChecks` in `backend/src/db/rows.ts` — the
  compiler and `rows.test.ts` tie those three together, so a half-done change fails rather than
  drifts. They tie three legs of four: `rows.test.ts` builds its subject from `schema.sql`, so the
  MIGRATION is held by `migrate.test.ts`'s "the two roads into a database", which migrates
  `schema/schema-base.sql` (the shape before 0001 — never edit it) and compares the result to a
  fresh database, column for column and null for null.
  `schema/` sits at the repository root, not in `backend/`, because it is SHARED GROUND like
  `testdata/` (ADR 0021): one database file, one schema and the same migrations, applied by
  whichever backend starts first — and `check-boundaries` refuses either backend reading the
  other's source tree. `db/open.ts` and `db/migrate.ts` resolve it from their own module, never
  from the working directory, so the service finds it wherever Node was started. Without it a column added everywhere but the migrations passed every check and
  reached the live file as `no such column`.
  `main.ts` applies what is pending at boot and a failure there is fatal on purpose. A database
  built from `schema.sql` is STAMPED, not migrated (ADR 0011). `make deploy` backs the file up
  before it restarts, so the backup predates the migration. **Never edit a migration that has
  run.**
- `schema/` — `schema.sql`, `migrations/` and `schema-base.sql` (see **Schema change**): the one
  schema either backend builds a database from, and the migrations either applies to the live
  file (ADR 0021). Shared ground, declared beside `testdata/` in `check-boundaries`, and moved out
  of `backend/src/db/` for exactly that reason: from there the Python could have read it only by
  reaching into another package's source. Beside them, `api/`: the HTTP door's description of
  itself, which the TypeScript generates and the Python serves (see **Door scenarios** in `recorded-cases.md`); and
  `mcp/server.json`, the MCP door's tool table, hand-written and read by both backends (ADR 0026).
