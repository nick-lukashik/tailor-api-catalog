import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    primaryKey,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'
import type { ApplyField } from '../vacancy/apply-form.js'
import type { Vacancy } from '../vacancy/vacancy-format.js'

// Platform tables every service with events carries: outbox and inbox.
export { inbox, outbox } from '../common/messaging/outbox.schema.js'

/** Millisecond precision, so an ISO string from JSON round-trips exactly. */
const at = (name: string) =>
    timestamp(name, {
        withTimezone: true,
        precision: 3,
    })

/** What the parser's quote check did, as the event carried it. */
export type QuoteCheck = {
    total: number
    kept: number
    dropped: {
        id: string
        text: string
        quote: string
    }[]
}

/**
 * A vacancy of the base. The columns next to the ids are copies of fields of
 * its current version, kept for filters and search; the document itself is in
 * `vacancy_versions`.
 */
export const vacancies = pgTable(
    'vacancies',
    {
        /** UUID v7, made by the service: newer vacancies sort later. */
        id: uuid('id').primaryKey(),
        state: text('state').notNull().default('open'),
        closedAt: at('closed_at'),
        /** The number of the current version; versions start at 1. */
        version: integer('version').notNull(),
        url: text('url'),
        /** The link without tracking params: the same key is the same vacancy. */
        urlKey: text('url_key'),
        /** A vacancy with the same company, title and place under another link (or none): the older one. */
        duplicateOf: uuid('duplicate_of'),
        /** The person whose raw item made the vacancy; null when a source found it on its own. */
        addedBy: uuid('added_by'),
        sourceKind: text('source_kind').notNull(),
        kind: text('kind').notNull(),
        title: text('title'),
        company: text('company'),
        role: text('role').notNull(),
        primaryTech: text('primary_tech'),
        seniority: text('seniority'),
        remote: text('remote').notNull(),
        location: text('location'),
        language: text('language'),
        aiRole: boolean('ai_role').notNull(),
        aiRequirements: boolean('ai_requirements').notNull(),
        tags: text('tags').array().notNull(),
        /** Names of the vacancy's skills of the kind `technology`. */
        technologies: text('technologies').array().notNull(),
        /** Company, title and place reduced to compare: the key of a soft duplicate. Null without a company or a title. */
        sameKey: text('same_key'),
        /** Lowercase text the `q` filter looks in: title, company, summary, skills, tags, requirements. */
        searchText: text('search_text').notNull(),
        createdAt: at('created_at').notNull().defaultNow(),
        updatedAt: at('updated_at').notNull().defaultNow(),
    },
    t => [
        uniqueIndex('vacancies_url_key_idx').on(t.urlKey).where(sql`${t.urlKey} is not null`),
        index('vacancies_same_key_idx').on(t.sameKey),
        index('vacancies_state_id_idx').on(t.state, t.id.desc()),
        index('vacancies_role_idx').on(t.role),
        index('vacancies_tags_idx').using('gin', t.tags),
        check('vacancies_state', sql`${t.state} in ('open', 'closed')`),
    ],
)

/** Every parsed form of a vacancy, never changed: the document in the single format and where it came from. */
export const vacancyVersions = pgTable(
    'vacancy_versions',
    {
        vacancyId: uuid('vacancy_id')
            .notNull()
            .references(() => vacancies.id),
        version: integer('version').notNull(),
        rawId: uuid('raw_id').notNull(),
        rawRevision: integer('raw_revision').notNull(),
        parseId: uuid('parse_id').notNull(),
        formatVersion: integer('format_version').notNull(),
        promptVersion: integer('prompt_version').notNull(),
        model: text('model').notNull(),
        document: jsonb('document').$type<Vacancy>().notNull(),
        /** SHA-256 of the document's canonical JSON: the same document is not stored twice in a row. */
        sha256: text('sha256').notNull(),
        quoteCheck: jsonb('quote_check').$type<QuoteCheck>().notNull(),
        createdAt: at('created_at').notNull().defaultNow(),
    },
    t => [
        primaryKey({
            columns: [
                t.vacancyId,
                t.version,
            ],
        }),
    ],
)

/** The apply form of a vacancy, apart from its document: the newest one read. */
export const applyForms = pgTable('apply_forms', {
    vacancyId: uuid('vacancy_id')
        .primaryKey()
        .references(() => vacancies.id),
    source: text('source').notNull(),
    url: text('url'),
    fields: jsonb('fields').$type<ApplyField[]>().notNull(),
    /** The parse the form came with. */
    parseId: uuid('parse_id').notNull(),
    updatedAt: at('updated_at').notNull().defaultNow(),
})

/**
 * Which vacancy a raw item of tailor-api-sources became, and how: a new
 * vacancy, a new version of its own vacancy, or one more link to a vacancy
 * that was already in the base.
 */
export const rawVacancies = pgTable(
    'raw_vacancies',
    {
        rawId: uuid('raw_id').primaryKey(),
        vacancyId: uuid('vacancy_id')
            .notNull()
            .references(() => vacancies.id),
        outcome: text('outcome').notNull(),
        /** The version of the vacancy this raw item last made or matched. */
        version: integer('version').notNull(),
        addedBy: uuid('added_by'),
        createdAt: at('created_at').notNull().defaultNow(),
        updatedAt: at('updated_at').notNull().defaultNow(),
    },
    t => [
        index('raw_vacancies_vacancy_idx').on(t.vacancyId),
        check('raw_vacancies_outcome', sql`${t.outcome} in ('created', 'updated', 'duplicate')`),
    ],
)
