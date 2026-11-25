import { Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, ParseUUIDPipe, Post, Query } from '@nestjs/common'
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger'
import { TailorAccess } from '../access/access.guard.js'
import { notFound } from '../common/http/app-error.js'
import { ApiErrors } from '../common/openapi/openapi.js'
import {
    type ByRawQuery,
    byRawQuerySchema,
    byRawSchema,
    facetsSchema,
    type VacancyFilters,
    type VacancyListQuery,
    vacancyCardSchema,
    vacancyFiltersSchema,
    vacancyListQuerySchema,
    vacancyListSchema,
    vacancySummarySchema,
    vacancyVersionSchema,
} from './catalog.schemas.js'
import { CatalogService } from './catalog.service.js'

const vacancyId = () =>
    new ParseUUIDPipe({
        exceptionFactory: () => notFound('Vacancy'),
    })

/** The base of vacancies: one for everyone who may use Tailor. */
@ApiTags('vacancies')
@Controller('vacancies')
@TailorAccess()
export class CatalogController {
    constructor(private readonly catalog: CatalogService) {}

    @Get()
    @ApiOperation({
        summary: 'Vacancies, newest first, with filters and paging',
        description:
            'Filters combine with AND; within `role`, `primaryTech` and `remote` several values are OR, within `tags` and `q` every value must match. `state` is `open` unless given.',
    })
    @ApiOkResponse({
        standardSchema: vacancyListSchema,
    })
    @ApiErrors(400, 401, 403)
    list(
        @Query({
            schema: vacancyListQuerySchema,
        })
        query: VacancyListQuery,
    ) {
        return this.catalog.list(query)
    }

    @Get('facets')
    @ApiOperation({
        summary:
            'What the vacancies have: kinds, roles, primary technologies, tags, remote modes, locations and AI requirements with counts',
        description:
            'Takes the filters of the list. Each facet counts among what the other filters select (its own filter left out); `total` is what every filter selects. `state` is `open` unless given.',
    })
    @ApiOkResponse({
        standardSchema: facetsSchema,
    })
    @ApiErrors(400, 401, 403)
    facets(
        @Query({
            schema: vacancyFiltersSchema,
        })
        query: VacancyFilters,
    ) {
        return this.catalog.facets(query)
    }

    @Get('by-raw')
    @ApiOperation({
        summary: 'Which vacancy each raw item became (`rawIds=a,b`), and whether the base already had it',
    })
    @ApiOkResponse({
        standardSchema: byRawSchema,
    })
    @ApiErrors(400, 401, 403)
    byRaw(
        @Query({
            schema: byRawQuerySchema,
        })
        query: ByRawQuery,
    ) {
        return this.catalog.byRaw(query.rawIds)
    }

    @Get(':id')
    @ApiOperation({
        summary:
            'The card of a vacancy: its current version with the requirement table, the quote check, the apply form, versions and duplicates',
        description:
            'The raw text is not here: it belongs to tailor-api-sources (`source.rawId`), and the full report of the parse to tailor-api-parser (`source.parseId`).',
    })
    @ApiOkResponse({
        standardSchema: vacancyCardSchema,
    })
    @ApiErrors(401, 403, 404)
    card(@Param('id', vacancyId()) id: string) {
        return this.catalog.card(id)
    }

    @Get(':id/versions/:version')
    @ApiOperation({
        summary: 'One version of a vacancy with its document, as it was stored',
    })
    @ApiOkResponse({
        standardSchema: vacancyVersionSchema,
    })
    @ApiErrors(401, 403, 404)
    version(
        @Param('id', vacancyId()) id: string,
        @Param(
            'version',
            new ParseIntPipe({
                exceptionFactory: () => notFound('Vacancy version'),
            }),
        )
        version: number,
    ) {
        return this.catalog.version(id, version)
    }

    @Post(':id/close')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Close a vacancy: it leaves the default list, and `catalog.vacancy.closed.v1` is published',
    })
    @ApiOkResponse({
        standardSchema: vacancySummarySchema,
    })
    @ApiErrors(401, 403, 404)
    close(@Param('id', vacancyId()) id: string) {
        return this.catalog.close(id)
    }

    @Post(':id/reopen')
    @HttpCode(HttpStatus.OK)
    @ApiOperation({
        summary: 'Open a closed vacancy again',
    })
    @ApiOkResponse({
        standardSchema: vacancySummarySchema,
    })
    @ApiErrors(401, 403, 404)
    reopen(@Param('id', vacancyId()) id: string) {
        return this.catalog.reopen(id)
    }
}
