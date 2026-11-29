import { Inject, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common'
import { DB } from '../common/database/database.js'
import type { Envelope } from '../common/messaging/event.js'
import { processOnce } from '../common/messaging/inbox.js'
import { OutboxRelay } from '../common/messaging/outbox-relay.js'
import { PermanentError, RabbitMq } from '../common/messaging/rabbitmq.js'
import { defineQueue } from '../common/messaging/topology.js'
import type { Db } from '../db/types.js'
import { PARSER_PRODUCER, vacancyParsedV1 } from './catalog.events.js'
import { UpsertService } from './upsert.service.js'

/** This service's queue for the vacancies of tailor-api-parser. */
export const vacancyParsedQueue = defineQueue('tailor-api-catalog.vacancy-parsed', [
    {
        producer: PARSER_PRODUCER,
        types: [
            vacancyParsedV1.type,
        ],
    },
])

/**
 * `parser.vacancy.parsed.v1` → the vacancy in the base, with the inbox row and
 * the `catalog.vacancy.upserted.v1` event in one transaction: a redelivered
 * event changes nothing.
 */
@Injectable()
export class VacancyParsedConsumer implements OnApplicationBootstrap {
    private readonly logger = new Logger(VacancyParsedConsumer.name)

    constructor(
        @Inject(DB) private readonly db: Db,
        private readonly upserts: UpsertService,
        private readonly rabbit: RabbitMq,
        private readonly relay: OutboxRelay,
    ) {}

    async onApplicationBootstrap() {
        await this.rabbit.subscribe(vacancyParsedQueue, async event => {
            await this.handle(event)
        })
    }

    async handle(envelope: Envelope): Promise<'processed' | 'duplicate'> {
        const parsed = vacancyParsedV1.schema.safeParse(envelope)
        if (!parsed.success) throw new PermanentError('invalid payload')
        const event = parsed.data
        const outcome = await processOnce(
            this.db,
            {
                consumer: vacancyParsedQueue.name,
                eventId: event.eventId,
                type: event.type,
            },
            async tx => {
                const result = await this.upserts.upsert(tx, event.payload)
                this.logger.log(
                    {
                        rawId: event.payload.rawId,
                        ...result,
                    },
                    'Vacancy upserted',
                )
            },
        )
        if (outcome === 'processed') this.relay.kick()
        else
            this.logger.log(
                {
                    eventId: event.eventId,
                },
                'Duplicate event ignored',
            )
        return outcome
    }
}
