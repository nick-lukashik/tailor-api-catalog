# tailor-api-catalog

A service of Tailor (a CV per vacancy) that does one thing: it keeps the **base of vacancies**. Every `parser.vacancy.parsed.v1` becomes a vacancy, or a new version of one, or meets one the base already has; vacancies with the same company and title under another link are linked as soft duplicates (D-141: the place is left out). People find vacancies by kind, role, primary technology, tags, remote mode, location, `aiRequirements` and words, and close or reopen them. One base for everyone: a person's own pool and applications belong to `tailor-api-tracker` (step 1.3).

Built from [`nest-starter`](https://github.com/nick-lukashik/nest-starter) (`.template-version`) with RabbitMQ (outbox, inbox, consumer) from [`nest-example`](https://github.com/nick-lukashik/nest-example). No pg-boss: a vacancy is stored in the consumer's own transaction.

## Getting started

```sh
pnpm install
pnpm infra:up        # Postgres :5432 and RabbitMQ :5672 (app/app)
pnpm env:local       # .env from .env.example: port 4004
pnpm db:migrate
pnpm dev
pnpm verify          # lint + typecheck + build + test (Docker, or TEST_DATABASE_URL and TEST_RABBITMQ_URL)
```

## Environment

| Variable                                                                                                | Default                                       | What                                                                                                        |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`, `RABBITMQ_URL`                                                                          | none (secrets)                                | this service's Postgres, the platform's RabbitMQ                                                            |
| `ACCESS_MODE`, `ID_JWKS_URL`, `TOKEN_ISSUER`, `TOKEN_AUDIENCE`                                          | `token`, the platform's                       | as in tailor-api-profile                                                                                    |
| `INTERNAL_API_TOKEN`                                                                                    | required                                      | the token tailor-api-tracker and tailor-api-generator send to `/api/v1/internal/*` (at least 32 characters) |
| `PARSER_URL`, `PARSER_TOKEN`                                                                            | `http://tailor-api-parser.prod.svc`, required | the parser's current versions (`GET /internal/versions`, cached a minute) and its `INTERNAL_API_TOKEN`      |
| `NODE_ENV`, `PORT`, `LOG_LEVEL`, `APP_VERSION`, `METRICS_PORT`, `TRUST_PROXY_HOPS`, `SHUTDOWN_DELAY_MS` | as in nest-starter                            | `PORT` 4004 locally                                                                                         |

## How a parsed vacancy enters the base

`UpsertService` (`src/catalog/upsert.service.ts`), inside the consumer's transaction, serialized by an advisory lock per raw item and per link:

- the raw item already led to a vacancy: a new version of it, if the document changed (SHA-256 of its canonical JSON); outcome `updated`;
- its link key is the key of a vacancy the base has: that vacancy (a new version if the document changed); outcome `duplicate`;
- else a new vacancy, outcome `created`.

A vacancy that points at no other gets `duplicateOf` = the oldest older vacancy with the same soft key (company without legal form, title without gender remarks; `src/catalog/keys.ts`), on creation and on every new version: linked, not merged, never unlinked by code.

Documents are in the vacancy format 4 (D-140, D-145, D-164): a skill has `name` as the posting wrote it, `canonical` (the parser's dictionary name), `oneOf`, the group of alternatives it belongs to, and `family`, the family of technologies doing the same job; a requirement has the `families` of its technologies. The `technologies` column and facets use `canonical`; the search text holds both. A stored older document is read as format 4: `canonical` = `name` for format 1 (it had only the dictionary's spelling), `oneOf: null` for formats 1 and 2, `family: null` and `families: []` for formats 1 to 3; the version's `formatVersion` still says which format wrote it.

The apply form is stored apart, replaced with every new version that brings one. The raw item's link to its vacancy (`raw_vacancies`) tells the intake screen where each item ended.

## API

Every route needs the `tailor` role. The web reaches them through `tailor-api-gateway`.

| Method and path                                           | Response                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/vacancies`                                   | newest first, `limit` (1–100, 30) and `cursor`; filters `state` (`open` default, `closed`, `all`), `kind`, `role` (comma: any), `primaryTech` (comma: any, case ignored), `tags` (comma: all), `remote` (comma: any), `location` (a part), `aiRequirements`, `duplicates=false`, `q` (every word in title, company, summary, skills, tags, requirements); `total` counts every page |
| `GET /api/v1/vacancies/facets`                            | kinds, roles, primary technologies, tags, remote modes, locations and `aiRequirements` with counts, under the same filters as the list: each facet counts among what the other filters select (its own left out), `total` under all of them                                                                                                                                         |
| `GET /api/v1/vacancies/by-raw?rawIds=a,b`                 | which vacancy each raw item became, its outcome and a soft duplicate                                                                                                                                                                                                                                                                                                                |
| `GET /api/v1/internal/vacancies/:id`                      | the card, for other services with the service token (`Authorization: Bearer <INTERNAL_API_TOKEN>`); like the person's card it has `parse: { promptVersion, formatVersion, stale }`, stale when the parser makes a newer prompt or format now (D-175; nothing reparses by itself)                                                                                                    |
| `GET /api/v1/vacancies/:id`                               | the card: the row, the current document (`requirementItems` is the requirement table: text, importance, categories, technologies, quote), the source (raw id and revision, parse id, versions, model), the quote check, the apply form, versions, linked duplicates                                                                                                                 |
| `GET /api/v1/vacancies/:id/versions/:version`             | one stored version with its document                                                                                                                                                                                                                                                                                                                                                |
| `POST /api/v1/vacancies/:id/close`, `.../reopen`          | closes (announced; closing twice announces once) or opens again                                                                                                                                                                                                                                                                                                                     |
| `GET /api/v1/me`, `GET /health/live`, `GET /health/ready` | ready: 503 without Postgres; RabbitMQ reported, not required                                                                                                                                                                                                                                                                                                                        |

The raw text and the full parse report are not here: they belong to sources and the parser; the gateway's card adds them.

## Events

| Type                          | Direction                                            | Payload                                                                                                                                                     |
| ----------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parser.vacancy.parsed.v1`    | consumed (queue `tailor-api-catalog.vacancy-parsed`) | the parser's: ids, source, versions, the vacancy, the apply form, the quote check. An event off the contract goes to the dead letters                       |
| `catalog.vacancy.upserted.v1` | published (exchange `tailor-catalog.events`)         | `{ vacancyId, version, outcome: created \| updated \| duplicate \| reopened, rawId, addedBy, vacancy }` (`vacancy`: the summary a list shows, as it is now) |
| `catalog.vacancy.closed.v1`   | published                                            | `{ vacancyId, vacancy }`                                                                                                                                    |

## Database

| Table              | What                                                                                                                                                                                                                                                                                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vacancies`        | a vacancy: state, current version, link and its key (unique), `duplicate_of`, `added_by`, copies of the fields filters need (kind, title, company, role, primary technology, seniority, remote, location, language, AI flags, tags, technologies by their canonical names), the soft key and the search text |
| `vacancy_versions` | every stored document, never changed: raw id and revision, parse id, format and prompt versions, model, the document, its SHA-256, the quote check                                                                                                                                                           |
| `apply_forms`      | the newest apply form of a vacancy                                                                                                                                                                                                                                                                           |
| `raw_vacancies`    | raw item → vacancy, outcome, version                                                                                                                                                                                                                                                                         |
| `outbox`, `inbox`  | the platform's event tables                                                                                                                                                                                                                                                                                  |

Search is `LIKE` over a lowercase text column; enough for the base of one person. When it grows, a `pg_trgm` or full-text index is a migration of its own.

## Time budgets

A dependency that hangs fails the request fast instead of filling the pool (service contract, "Time budgets"):

| Budget                               | Value                      | Where                                                                                               | When exceeded                                                                                           |
| ------------------------------------ | -------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Whole request                        | 10 s                       | `RequestTimeoutInterceptor` via `RouteBudgetInterceptor` (`src/request-budget.ts`)                  | 504 `TIMEOUT`; `http_server_request_timeouts_total`                                                     |
| SQL statement                        | 5 s                        | `statement_timeout`, a startup parameter of every pool connection (`DATABASE_TIMEOUTS`)             | 503 `UNAVAILABLE`                                                                                       |
| Waiting for a lock                   | 2 s                        | `lock_timeout` (row and table locks, e.g. a migration's `ALTER TABLE`)                              | 503 `UNAVAILABLE`                                                                                       |
| Transaction idle without a statement | 10 s                       | `idle_in_transaction_session_timeout`: the server ends a leaked transaction                         | the connection is closed and replaced                                                                   |
| Waiting for a pool connection        | 2 s                        | `connectionTimeoutMillis`; the pool is bounded by `DATABASE_POOL_MAX` (10)                          | 503 `UNAVAILABLE` ("Database is busy")                                                                  |
| Request body                         | 1 MiB                      | the JSON and urlencoded body parsers (`BODY_LIMIT` in `src/app.setup.ts`), also chunked             | 413 `PAYLOAD_TOO_LARGE`                                                                                 |
| Migration waiting for a lock         | 1 s per run, up to 10 runs | `lock_timeout` of the migration connection (`MIGRATION_LOCKS` in `src/common/database/database.ts`) | the run is rolled back and repeated after 1–10 s; after about 1 min the Job fails and the rollout stops |

503s from Postgres are logged with the reason only (never the SQL) and counted in `http_server_database_failures_total{reason}`; `db_pool_connections{state=total|idle|waiting}` shows the pool. Postgres also has a 6 s client reply deadline: a connection whose server never replies is closed and removed from the pool.

## Migrations

`node dist/db/migrate.js` runs in the migrate Job before the new pods, while the old pods keep serving. So:

- **Compatible with the running code.** The old version runs during the Job, during the rollout and after a rollback. Add first (a column, a table, an index), switch the code in the next release, remove the old in the release after that. Never rename or drop in the same release that stops using it.
- **Forward only.** There are no down migrations; a rollback in gitops brings back the old image, which works with the new schema because of the rule above.
- **Short locks.** A DDL statement waiting for a lock holds up every later query on that table. The migration connection waits at most 1 s, below the app's 2 s, so the app's queries get through; the run (one transaction for every pending migration) is then rolled back and repeated, up to 10 times (`MIGRATION_LOCKS`, each retry logged). Once a statement holds its lock, it holds it until the end: a rewrite of a big table or an index on it is planned on its own, not mixed into a feature migration.
- **Data in batches.** Backfilling existing rows is a job, in batches, not an `UPDATE` of the whole table in the migration.

## Docker

```sh
# @nick-lukashik/auth needs the GitHub Packages token: the user-level ~/.npmrc as the secret `npmrc`
docker build --secret id=npmrc,src=$HOME/.npmrc --build-arg APP_VERSION=$(git rev-parse HEAD) -t tailor-api-catalog .
docker run --rm --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --user 10001:10001 -p 4000:3000 -p 9464:9464 -e DATABASE_URL=... -e RABBITMQ_URL=... tailor-api-catalog
```

Base `node:26.13.1-trixie-slim`, stages `deps` → `build` and `prod-deps` → `runtime`, `APP_VERSION` the only build arg, uid `10001`, read-only root filesystem with `/tmp` writable, `PORT` 3000 in the image, metrics on 9464, `node dist/main.js` as PID 1 with the 25 s shutdown deadline of `main.ts`; as in `nest-starter`.

## CI

`.github/workflows/ci.yml` calls the org reusable workflows from `nick-lukashik/.github` by the moving major tag `@v1`, never `@master`:

- job `ci`: `build.yml@v1.1.0` with `kind: api`, `services: postgres,rabbitmq` and `github-packages: true` (the token for `@nick-lukashik/auth`, passed to the image build as the secret `npmrc`). It exports the service containers as `TEST_DATABASE_URL` and `TEST_RABBITMQ_URL`, runs `pnpm verify` and builds the image with `APP_VERSION=<full SHA>`; on `master` it pushes the image to GHCR and outputs its digest. A change to docs only skips all of it. The required check is `ci / verify`.
- job `deploy`: on `master`, when an image was pushed: `deploy-pr.yml@v1` opens the gitops PR with the new digest. Secrets are passed explicitly, never `secrets: inherit`.

`test/global-setup.ts` uses `TEST_DATABASE_URL` and `TEST_RABBITMQ_URL` when both are set, else starts Postgres and RabbitMQ in Testcontainers. Plain `DATABASE_URL` and `RABBITMQ_URL` are never used, because the tests truncate tables and purge queues.

## Deploy

As every api of the platform ([service runtime contract](https://github.com/nick-lukashik/.github/blob/master/docs/service-contract.md), kind **api**): `apps/tailor-api-catalog/prod` in gitops with `components/service`, `components/api` and `components/internal`: no route. Two pods (`maxReplicas: 2`, D-128).

- Image: `build.yml@v1.1.0` with `github-packages: true` (`@nick-lukashik/auth`), `ghcr.io/nick-lukashik/tailor-api-catalog`, deployed by digest; the deploy PR updates the digest.
- Callers listed in its folder (NetworkPolicy): `tailor-api-gateway`, `tailor-api-tracker`, `tailor-api-generator`. It calls `id-api` (JWKS): each of those lists it.
- ConfigMap `tailor-api-catalog-config`: `LOG_LEVEL`, `DATABASE_POOL_MAX=3`. Everything else has its production value as the default; `ACCESS_MODE` stays `token`.
- SealedSecret `tailor-api-catalog-secrets`: `DATABASE_URL`, `RABBITMQ_URL`, `INTERNAL_API_TOKEN` (the tracker's, the generator's and the parser's `CATALOG_TOKEN`), `PARSER_TOKEN`. Sealed by the owner with `scripts/seal-tailor-v1.sh` of infra.
- Data: database and role `tailor_catalog`; RabbitMQ user `tailor-api-catalog`, exchange `tailor-catalog.events`, queue `tailor-api-catalog.vacancy-parsed`.
- Migrations: the Sync-hook Job `node dist/db/migrate.js` (wave 0) before the Deployment; the rules of a migration are in "Migrations".

Conventions for agents and people: `AGENTS.md`; library rules: `.claude/rules/`.
