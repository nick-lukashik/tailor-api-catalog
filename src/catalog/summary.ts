import type { VacancyRow } from '../db/types.js'
import type { Vacancy } from '../vacancy/vacancy-format.js'
import type { VacancySummary } from './catalog.schemas.js'

/** A row of `vacancies` as the API and the events show it. */
export const toSummary = (row: VacancyRow): VacancySummary => ({
    id: row.id,
    state: row.state as VacancySummary['state'],
    version: row.version,
    url: row.url,
    duplicateOf: row.duplicateOf,
    kind: row.kind as Vacancy['kind'],
    title: row.title,
    company: row.company,
    role: row.role as Vacancy['role'],
    primaryTech: row.primaryTech,
    seniority: row.seniority,
    remote: row.remote as Vacancy['remote'],
    location: row.location,
    language: row.language,
    aiRole: row.aiRole,
    aiRequirements: row.aiRequirements,
    tags: row.tags,
    technologies: row.technologies,
    sourceKind: row.sourceKind,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
})
