# AGENTS.md

`tailor-api-catalog`: the service of Tailor that keeps the base of vacancies: upserts from `parser.vacancy.parsed.v1`, versions, duplicates, apply forms, search and filters, closing; it publishes `catalog.vacancy.upserted.v1` and `catalog.vacancy.closed.v1`. Raw texts, parsing, a person's pool and applications belong to other services. The human-facing description is `README.md`.

## Commands

- `pnpm install`: dependencies (Node 26, pnpm 12; versions pinned exactly). `@nick-lukashik/auth` comes from GitHub Packages (`.npmrc` names the scope only; the token is user-level).
- `pnpm infra:up` / `pnpm infra:down` / `pnpm infra:reset`: Postgres 18 and RabbitMQ 4 from `compose.yaml`.
- `pnpm env:local`: `.env` from `.env.example`; `pnpm db:migrate`: build, migrations; `pnpm dev`: build, `tsc --watch` and `node --watch`.
- `pnpm verify`: lint + typecheck + build + test. It must be green before you hand work over; report the command and its actual result.
- `pnpm test:unit` (no Docker), `pnpm test:int` (Postgres and RabbitMQ in Testcontainers, or the ones at `TEST_DATABASE_URL` and `TEST_RABBITMQ_URL`; tables are truncated and the consumer's queues purged). Tests only through `vitest run`, never watch.
- `pnpm db:generate --name <what_it_changes>`: an SQL migration from `src/db/schema.ts`; read the generated SQL.
- `pnpm messaging:replay-dlq <queue> [--limit N]`: dead letters back to their queue.
- `pnpm openapi:write`: writes `openapi.json` (the contract other services copy) from the code, with no database or broker; a unit test fails while the committed file differs (D-180). Run it after any change to a route or a schema of the API.
- `pnpm contracts:pull`: the parser's OpenAPI snapshot and its generated types (see Structure); commit both, then `pnpm openapi:write`.
- `pnpm format`: Biome with fixes.

## Structure

- `src/main.ts`: entry point; `src/app.module.ts`: module wiring; `src/app.setup.ts`: HTTP setup (shared with the tests).
- `src/config/`: the Zod env schema (`env.ts`) and the `registerAs` groups (`config.ts`). Nothing else reads `process.env`.
- `src/common/`: infrastructure without business logic, from `nest-example`: `http`, `database`, `health`, `metrics`, `logging`, `openapi`, `context`, `messaging` (outbox, inbox, relay, consumers). `ids.ts`: UUID v7 made in code, so nothing needs PostgreSQL 18. Change shared code in `nest-example` first, then copy it here.
- `src/request-budget.ts`, `src/access/`: copied from `tailor-api-profile` (the per-route budget; `@TailorAccess()`, the open mode, `GET /me`).
- `src/db/`: Drizzle schema, types, `migrate.ts`; `drizzle/`: SQL migrations and `meta/` (generated).
- `src/vacancy/upgrade.ts`: reads a stored document of an older format as today's.
- `contracts/parser.openapi.json` and `src/contracts/parser.d.ts`: the parser's contract, copied and typed by `pnpm contracts:pull` (from `../tailor-api-parser/openapi.json` or `$CONTRACT_PARSER_URL`); never edited by hand, no copy of its schemas anywhere else (D-180). `src/contracts/upstream.ts`: the types, the enums the filters check, the narrow run-time check of the fields this service reads, and the parser's components in this service's own document.
- `src/catalog/`: `catalog.events.ts` (the consumed and published events), `keys.ts` (soft key, search text), `canonical-json.ts`, `upsert.service.ts`, `vacancy-parsed.consumer.ts`, `catalog.repository.ts`, `catalog.service.ts`, `catalog.controller.ts`, `catalog.schemas.ts`.
- `test/`: integration tests that publish the parser's event on the bus (`bus.ts`, `fixtures/vacancy.ts`) and read the result over HTTP.

## Conventions

- Code style is Biome's (`biome.json`): 4 spaces, single quotes, no `;`, lines up to 120 characters, objects and arrays always expanded, operators at the start of a wrapped line, `type` over `interface`, `string[]`, kebab-case file names. Run `pnpm format` after edits.
- ESM: relative imports end in `.js`. Injectable classes are imported as values, not `import type` (DI reads `emitDecoratorMetadata`). Non-classes go through a `Symbol` token (`DB`, `PG_POOL`).
- Controllers are thin: the schema on the parameter (`@Body({ schema })`, `@Query({ schema })`), a service call. SQL lives only in `*.repository.ts`.
- The contract is described by Zod schemas in `<feature>.schemas.ts` with `.meta({ id })`; OpenAPI (`/openapi.json`) is built from them. Responses through `@ApiOkResponse({ standardSchema })`, errors through `@ApiErrors(...)`.
- Events: declared with `defineEvent` next to their feature, published only with `enqueueEvent(tx, event)` in the transaction of the change, then `relay.kick()`. A consumer's effect and its inbox row commit together (`processOnce`). An event carries ids and versions, or the document a consumer must store; anything else is asked over HTTP from its owner.
- Degradation: readiness requires Postgres only; RabbitMQ is degradable (the outbox keeps events while it is down).
- A version is never changed; a new document is a new version, the same document (by hash) is not stored twice in a row.
- Duplicates by link are one vacancy; duplicates by company and title (place left out, D-141) are two vacancies linked by `duplicate_of`, never merged by code.
- Migrations: compatible with the code that is running (add → switch → remove, over separate releases), forward only, no long-locking DDL mixed into a feature migration, backfills as batched jobs ("Migrations" in `README.md`).
- A new environment variable: `src/config/env.ts` → a group in `src/config/config.ts` → `.env.example`. Secrets have no `.default()`.
- Logs: pino JSON, only `Logger` from `@nestjs/common`; the object first, a constant message. Secrets, tokens and personal data are never logged.
- English everywhere: code, comments (short and rare) and docs.
- No secrets, real IPs or e-mail addresses in files (examples use `example.com`).

## Library rules

Short rules for each library, checked against the installed versions. Read the relevant file before changing code in that area.

- `.claude/rules/nestjs.md`: NestJS 12, @nestjs/config, terminus, swagger (NestJS llms.txt).
- `.claude/rules/rabbitmq.md`: the capability copied from nest-example (amqplib).
- `.claude/rules/zod.md`: Zod 4 (Zod llms.txt).
- `.claude/rules/drizzle.md`: Drizzle ORM 0.45 and drizzle-kit 0.31 (Drizzle llms.txt).
- `.claude/rules/pino.md`: pino 10 and nestjs-pino 5 (docs summary).
- `.claude/rules/prometheus.md`: @prometheus-io/client (docs summary).
- `.claude/rules/vitest.md`: Vitest 5 (Vitest llms.txt and its guide for AI agents).
- `.claude/rules/testcontainers.md`: Testcontainers for Node 12 (docs summary).
- `.claude/rules/biome.md`: Biome 2 (docs summary).
