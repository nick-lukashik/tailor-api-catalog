import { Module } from '@nestjs/common'
import { CatalogController } from './catalog.controller.js'
import { CatalogRepository } from './catalog.repository.js'
import { CatalogService } from './catalog.service.js'
import { InternalCatalogController } from './internal.controller.js'
import { ParserClient } from './parser.client.js'
import { UpsertService } from './upsert.service.js'
import { VacancyParsedConsumer } from './vacancy-parsed.consumer.js'

/** The base of vacancies: the consumer that fills it and the API that reads it. */
@Module({
    controllers: [
        CatalogController,
        InternalCatalogController,
    ],
    providers: [
        CatalogRepository,
        UpsertService,
        CatalogService,
        ParserClient,
        VacancyParsedConsumer,
    ],
})
export class CatalogModule {}
