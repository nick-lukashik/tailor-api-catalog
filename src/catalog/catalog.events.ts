import { z } from 'zod'
import { defineEvent } from '../common/messaging/event.js'
import { applyFormSchema } from '../vacancy/apply-form.js'
import { vacancySchema } from '../vacancy/vacancy-format.js'
import { vacancySummarySchema } from './catalog.schemas.js'

/** The producer name of this service's events: exchange `tailor-catalog.events`. */
export const CATALOG_PRODUCER = 'tailor-catalog'

/** The producer whose `vacancy.parsed` this service consumes (tailor-api-parser). */
export const PARSER_PRODUCER = 'tailor-parser'

/** The contract of tailor-api-parser: a raw item was parsed. */
export const vacancyParsedV1 = defineEvent(
    'parser.vacancy.parsed.v1',
    PARSER_PRODUCER,
    z.object({
        parseId: z.uuid(),
        rawId: z.uuid(),
        rawRevision: z.number().int().min(1),
        source: z.object({
            sourceId: z.uuid(),
            sourceKind: z.string(),
            addedBy: z.uuid().nullable(),
            url: z.string().nullable(),
            urlKey: z.string().nullable(),
        }),
        versions: z.object({
            format: z.number().int(),
            prompt: z.number().int(),
            model: z.string(),
        }),
        vacancy: vacancySchema,
        applyForm: applyFormSchema.nullable(),
        quoteCheck: z.object({
            total: z.number().int(),
            kept: z.number().int(),
            dropped: z.array(
                z.object({
                    id: z.string(),
                    text: z.string(),
                    quote: z.string(),
                }),
            ),
        }),
    }),
)

export const upsertOutcomes = [
    /** A new vacancy of the base. */
    'created',
    /** A new version of the vacancy the raw item had made before. */
    'updated',
    /** The raw item is a vacancy the base already had (the same link). */
    'duplicate',
    /** A closed vacancy was opened again. */
    'reopened',
] as const

/**
 * Public contract: a raw item became a vacancy of the base, or met one that
 * was there. Ids, versions and the vacancy's summary (what a list shows, so a
 * consumer can keep a copy); the document is asked from this service.
 */
export const vacancyUpsertedV1 = defineEvent(
    'catalog.vacancy.upserted.v1',
    CATALOG_PRODUCER,
    z.object({
        vacancyId: z.uuid(),
        /** The current version of the vacancy. */
        version: z.number().int().min(1),
        outcome: z.enum(upsertOutcomes),
        /** The raw item that led here; null for a reopening. */
        rawId: z.uuid().nullable(),
        /** The person who added it, if a person did. */
        addedBy: z.uuid().nullable(),
        /** The vacancy as it is now (added in step 1.3; consumers of older events must not rely on it). */
        vacancy: vacancySummarySchema,
    }),
)

/** Public contract: a vacancy is no longer open. */
export const vacancyClosedV1 = defineEvent(
    'catalog.vacancy.closed.v1',
    CATALOG_PRODUCER,
    z.object({
        vacancyId: z.uuid(),
        /** The vacancy as it is now (added in step 1.3). */
        vacancy: vacancySummarySchema,
    }),
)
