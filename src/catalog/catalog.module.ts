import { Module } from '@nestjs/common'
import { CatalogController } from './catalog.controller.js'
import { CatalogRepository } from './catalog.repository.js'
import { CatalogService } from './catalog.service.js'
import { UpsertService } from './upsert.service.js'
import { VacancyParsedConsumer } from './vacancy-parsed.consumer.js'

/** The base of vacancies: the consumer that fills it and the API that reads it. */
@Module({
    controllers: [
        CatalogController,
    ],
    providers: [
        CatalogRepository,
        UpsertService,
        CatalogService,
        VacancyParsedConsumer,
    ],
})
export class CatalogModule {}
