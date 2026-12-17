# PostgreSQL 18 for local development and CI

Status: open. The public demo database on Neon runs PostgreSQL 18. Local
development and CI still run PostgreSQL 16, so a migration is tested on an
older major version than the one it is deployed to.

Anchors: `git grep -n "TODO(next-steps/postgres-18)"`

## What is known

The migrations, the seed without demo accounts, and the order flow pass on
PostgreSQL 18.7 and 16.14, checked on 2026-12-16 with temporary containers:
40 of 40 orders were placed, including after a BFF restart, `pg_dump` printed
the same schema for both versions, and Prisma reported no difference between
the migrated database and `schema.prisma`.

Changing only the image tag breaks the local stack:

- `postgres:18-alpine` exits at startup when a volume is mounted at
  `/var/lib/postgresql/data`, even an empty one. The mount must be
  `/var/lib/postgresql`.
- It also exits when the volume holds PostgreSQL 16 data, with either mount
  path. An existing local volume has to be removed or upgraded.

## Work

1. In `infra/docker/compose.yaml`, change the image to `postgres:18-alpine`
   and mount `postgres-data` at `/var/lib/postgresql`.
2. In `.github/workflows/ci.yml`, change the service image to
   `postgres:18-alpine`.
3. Update the `postgres` row in the
   [service inventory](../architecture/containers.md#service-inventory).
4. Recreate the local volumes with `./dev up full --fresh`. This deletes all
   local orders, accounts, and observability data.
5. Run `./dev smoke` and check that Prometheus still scrapes
   `postgres-exporter`. Version 0.16.0 has not been tested against
   PostgreSQL 18.

Until this is done, run a new migration against a temporary
`postgres:18-alpine` container before deploying it to the demo.
