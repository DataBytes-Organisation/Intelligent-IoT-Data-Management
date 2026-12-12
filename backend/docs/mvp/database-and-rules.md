# Database setup and dataset rules

Moved from the backend README. Commands run from `backend/`.

## Database migrations

The backend applies every file in `src/db/migrations` in number order each
time it starts (`npm start` or `node src/server.js`). Run the same step by hand
with `npm run migrate`. Set `SKIP_DB_MIGRATIONS=true` to turn it off, for
example where the database user cannot change the schema.

On an empty database it also creates the base tables from `src/db/schema.sql`
right after `001_auth.sql`. It never runs `schema.sql` when any base table
already exists, because that file drops dataset and time series tables.

Every new migration must be safe to run again (use `IF NOT EXISTS`,
`IF EXISTS` or a guarded `DO` block), because it runs on every start. The
timestamp and soft delete migrations find nothing to change on a fresh
database.

### Fresh database

1. Set `THINGSPEAK_DATASET_OWNER_ID` and
   `THINGSPEAK_DATASET_OWNER_PASSWORD` in `.env`.
2. Run `npm run migrate` (or start the backend once).
3. Run `npm run migrate:thingspeak-owner` to create the dedicated ThingSpeak
   service account.

### Existing database

Run `npm run migrate`, or start the backend. Migrations that are already
applied change nothing. The single file scripts (`npm run migrate:auth` and
the others in `package.json`) still work for running one migration.

Before `npm run migrate:soft-delete`, every existing dataset must have a valid
`created_by` value. The migration stops without changing the schema if it finds
an unowned dataset. Assign an owner from `auth_users`, then rerun the command.
It makes `created_by` mandatory and replaces the former global name constraint
with active owner-scoped name uniqueness.

## Dataset visibility

Dataset list, detail, series, series-filter, and timestamp endpoints require
authentication. They return active datasets created by the authenticated user
plus the shared ThingSpeak dataset owned by
`THINGSPEAK_DATASET_OWNER_ID`. They do not return another user's datasets or
soft-deleted datasets.

## Ingestion ownership

Every ingestion path must create or find a dataset using its owner:

```sql
INSERT INTO datasets (name, created_by, updated_by)
VALUES ($1, $2, $2)
ON CONFLICT (created_by, name) WHERE deleted_at IS NULL
DO UPDATE SET updated_by = EXCLUDED.updated_by,
              updated_at = CURRENT_TIMESTAMP;
```

## CSV upload limits

The dataset import APIs accept the frontend's reviewed CSV rows as JSON. Each
`POST /api/datasets` or `PUT /api/datasets/:id` request is limited to **10 MiB**
and **10,000 rows**, with one to eight sensor mappings. Larger CSV files must
be split into separate uploads. See `docs/mvp/api-contract.md` for the exact
request and error-response contract.
