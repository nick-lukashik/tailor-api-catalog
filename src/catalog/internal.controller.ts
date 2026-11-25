import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { Internal } from '@nick-lukashik/auth/nest'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import { vacancyCardSchema } from './catalog.schemas.js'
import { CatalogService } from './catalog.service.js'

const vacancyId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Vacancy'),
    })

/**
 * For other Tailor services, with the service token: the card of a vacancy
 * when no person's token is at hand (a consumer of an event, a job).
 */
@ApiTags('internal')
@Controller('internal/vacancies')
@Internal()
export class InternalCatalogController {
    constructor(private readonly catalog: CatalogService) {}

    @Get(':id')
    @ApiOperation({
        summary: 'The card of a vacancy, for tailor-api-tracker and tailor-api-generator',
    })
    @ApiOkResponse({
        standardSchema: vacancyCardSchema,
    })
    @ApiErrors(401, 404)
    card(@Param('id', vacancyId()) id: string) {
        return this.catalog.card(id)
    }
}
