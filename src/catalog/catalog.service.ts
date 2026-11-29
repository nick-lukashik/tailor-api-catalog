import { Inject, Injectable } from '@nestjs/common'
import { z } from 'zod'
import { DB } from '../common/database/database.js'
import { notFound } from '../common/http/app-error.js'
import { cursorCodec } from '../common/http/cursor.js'
import { enqueueEvent } from '../common/messaging/outbox.js'
import { OutboxRelay } from '../common/messaging/outbox-relay.js'
import type { ApplyFormSource } from '../contracts/upstream.js'
import type { Db, VacancyVersionRow } from '../db/types.js'
import { asCurrentFormat } from '../vacancy/upgrade.js'
import { vacancyClosedV1, vacancyUpsertedV1 } from './catalog.events.js'
import { CatalogRepository } from './catalog.repository.js'
import type { VacancyCard, VacancyFilters, VacancyListQuery, VacancySummary } from './catalog.schemas.js'
import { ParserClient, parseStale } from './parser.client.js'
import { toSummary } from './summary.js'

const cursor = cursorCodec(
    z.object({
        id: z.uuid(),
    }),
)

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
        private readonly parser: ParserClient,
    ) {}

    async list(query: VacancyListQuery) {
        const after = query.cursor ? cursor.decode(query.cursor).id : undefined
        const [rows, total] = await Promise.all([
            this.repository.list(query, after),
            this.repository.count(query),
        ])
        const page = rows.slice(0, query.limit)
        const last = page.at(-1)
        return {
            items: page.map(toSummary),
            total,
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
        const [current, versions, form, linked, parser] = await Promise.all([
            this.repository.findVersion(id, row.version),
            this.repository.versionsOf(id),
            this.repository.applyFormOf(id),
            this.repository.linkedTo(row),
            this.parser.versions(),
        ])
        if (!current) throw new Error(`vacancy ${id} has no version ${row.version}`)
        return {
            vacancy: toSummary(row),
            document: asCurrentFormat(current.document),
            source: toVersionRef(current),
            quoteCheck: current.quoteCheck,
            parse: {
                promptVersion: current.promptVersion,
                formatVersion: current.formatVersion,
                stale: parseStale(current, parser),
            },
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

    facets(query: VacancyFilters) {
        return this.repository.facets(query)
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
                        vacancy: toSummary(closed),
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
                        vacancy: toSummary(opened),
                    },
                }),
            )
            return opened
        })
        this.relay.kick()
        return toSummary(row)
    }
}
