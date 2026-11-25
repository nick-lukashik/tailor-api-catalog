import { Inject, Injectable } from '@nestjs/common'
import { z } from 'zod'
import { DB } from '../common/database/database.js'
import { notFound } from '../common/http/app-error.js'
import { cursorCodec } from '../common/http/cursor.js'
import { enqueueEvent } from '../common/messaging/outbox.js'
import { OutboxRelay } from '../common/messaging/outbox-relay.js'
import type { Db, VacancyRow, VacancyVersionRow } from '../db/types.js'
import type { ApplyFormSource } from '../vacancy/apply-form.js'
import { asCurrentFormat } from '../vacancy/upgrade.js'
import type { Vacancy } from '../vacancy/vacancy-format.js'
import { vacancyClosedV1, vacancyUpsertedV1 } from './catalog.events.js'
import { CatalogRepository } from './catalog.repository.js'
import type { VacancyCard, VacancyListQuery, VacancySummary } from './catalog.schemas.js'

const cursor = cursorCodec(
    z.object({
        id: z.uuid(),
    }),
)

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

const toVersionRef = (row: Omit<VacancyVersionRow, 'document' | 'quoteCheck'>) => ({
    version: row.version,
    rawId: row.rawId,
    rawRevision: row.rawRevision,
    parseId: row.parseId,
    formatVersion: row.formatVersion,
    promptVersion: row.promptVersion,
    model: row.model,
    createdAt: row.createdAt.toISOString(),
})

/** The base as people read it, and the two things they change: closing a vacancy and opening it again. */
@Injectable()
export class CatalogService {
    constructor(
        @Inject(DB) private readonly db: Db,
        private readonly repository: CatalogRepository,
        private readonly relay: OutboxRelay,
    ) {}

    async list(query: VacancyListQuery) {
        const after = query.cursor ? cursor.decode(query.cursor).id : undefined
        const rows = await this.repository.list(query, after)
        const page = rows.slice(0, query.limit)
        const last = page.at(-1)
        return {
            items: page.map(toSummary),
            nextCursor:
                rows.length > query.limit && last
                    ? cursor.encode({
                          id: last.id,
                      })
                    : null,
        }
    }

    async card(id: string): Promise<VacancyCard> {
        const row = await this.repository.find(id)
        if (!row) throw notFound('Vacancy')
        const [current, versions, form, linked] = await Promise.all([
            this.repository.findVersion(id, row.version),
            this.repository.versionsOf(id),
            this.repository.applyFormOf(id),
            this.repository.linkedTo(row),
        ])
        if (!current) throw new Error(`vacancy ${id} has no version ${row.version}`)
        return {
            vacancy: toSummary(row),
            document: asCurrentFormat(current.document),
            source: toVersionRef(current),
            quoteCheck: current.quoteCheck,
            applyForm: form
                ? {
                      source: form.source as ApplyFormSource,
                      url: form.url,
                      fields: form.fields,
                      updatedAt: form.updatedAt.toISOString(),
                  }
                : null,
            versions: versions.map(toVersionRef),
            duplicates: linked.map(toSummary),
        }
    }

    async version(id: string, version: number) {
        const row = await this.repository.findVersion(id, version)
        if (!row) throw notFound('Vacancy version')
        return {
            ...toVersionRef(row),
            document: asCurrentFormat(row.document),
            quoteCheck: row.quoteCheck,
        }
    }

    async byRaw(rawIds: string[]) {
        const links = await this.repository.rawLinks(rawIds)
        const rows = await this.repository.findMany([
            ...new Set(links.map(link => link.vacancyId)),
        ])
        const byId = new Map(
            rows.map(row => [
                row.id,
                row,
            ]),
        )
        return {
            items: links.map(link => {
                const vacancy = byId.get(link.vacancyId)
                return {
                    rawId: link.rawId,
                    vacancyId: link.vacancyId,
                    outcome: link.outcome as 'created' | 'updated' | 'duplicate',
                    version: link.version,
                    similarTo: vacancy?.duplicateOf ?? null,
                    title: vacancy?.title ?? null,
                    company: vacancy?.company ?? null,
                }
            }),
        }
    }

    facets() {
        return this.repository.facets()
    }

    /** Closes an open vacancy and announces it; closing a closed one changes nothing. */
    async close(id: string): Promise<VacancySummary> {
        const row = await this.db.transaction(async tx => {
            const locked = await this.repository.lockVacancy(tx, id)
            if (!locked) throw notFound('Vacancy')
            if (locked.state === 'closed') return locked
            const closed = await this.repository.updateVacancy(tx, id, {
                state: 'closed',
                closedAt: new Date(),
            })
            await enqueueEvent(
                tx,
                vacancyClosedV1.create({
                    aggregateId: id,
                    payload: {
                        vacancyId: id,
                    },
                }),
            )
            return closed
        })
        this.relay.kick()
        return toSummary(row)
    }

    /** Opens a closed vacancy again and announces it; an open one stays as it is. */
    async reopen(id: string): Promise<VacancySummary> {
        const row = await this.db.transaction(async tx => {
            const locked = await this.repository.lockVacancy(tx, id)
            if (!locked) throw notFound('Vacancy')
            if (locked.state === 'open') return locked
            const opened = await this.repository.updateVacancy(tx, id, {
                state: 'open',
                closedAt: null,
            })
            await enqueueEvent(
                tx,
                vacancyUpsertedV1.create({
                    aggregateId: id,
                    payload: {
                        vacancyId: id,
                        version: opened.version,
                        outcome: 'reopened',
                        rawId: null,
                        addedBy: null,
                    },
                }),
            )
            return opened
        })
        this.relay.kick()
        return toSummary(row)
    }
}
