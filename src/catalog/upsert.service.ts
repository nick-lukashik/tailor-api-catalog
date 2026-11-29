import { Injectable } from '@nestjs/common'
import type { z } from 'zod'
import { uuidv7 } from '../common/ids.js'
import { enqueueEvent } from '../common/messaging/outbox.js'
import type { NewVacancy, Tx, VacancyRow } from '../db/types.js'
import type { Vacancy } from '../vacancy/vacancy-format.js'
import { documentHash } from './canonical-json.js'
import { type vacancyParsedV1, vacancyUpsertedV1 } from './catalog.events.js'
import { CatalogRepository } from './catalog.repository.js'
import { sameKey, searchText } from './keys.js'
import { toSummary } from './summary.js'

type Parsed = z.output<typeof vacancyParsedV1.schema>['payload']

export type UpsertResult = {
    vacancyId: string
    version: number
    outcome: 'created' | 'updated' | 'duplicate'
    /** Whether a version was added. */
    versionAdded: boolean
}

/** The columns of `vacancies` that copy the document. */
const columnsOf = (document: Vacancy) =>
    ({
        kind: document.kind,
        title: document.title,
        company: document.company,
        role: document.role,
        primaryTech: document.primaryTech,
        seniority: document.seniority,
        remote: document.remote,
        location: document.location,
        language: document.language,
        aiRole: document.aiRole,
        aiRequirements: document.aiRequirements,
        tags: document.tags,
        // The dictionary's names: the filter and the facets count one technology once, however a posting spells it.
        technologies: [
            ...new Set(document.skills.filter(skill => skill.kind === 'technology').map(skill => skill.canonical)),
        ],
        sameKey: sameKey(document),
        searchText: searchText(document),
    }) satisfies Partial<NewVacancy>

/**
 * A parsed vacancy into the base, inside the consumer's transaction:
 * - the raw item already led to a vacancy: a new version of it, if the document changed;
 * - its link is the link of a vacancy the base has: that vacancy (a duplicate), with a new version if the document changed;
 * - else a new vacancy.
 * A vacancy that points at no other gets `duplicateOf` = the oldest vacancy with the same company and title (D-141),
 * on creation and on every new version (a new parse can bring the key); a link is never undone or merged.
 * Every case ends with `catalog.vacancy.upserted.v1` in the outbox.
 */
@Injectable()
export class UpsertService {
    constructor(private readonly repository: CatalogRepository) {}

    async upsert(tx: Tx, parsed: Parsed): Promise<UpsertResult> {
        const { source } = parsed
        // One at a time per link and per raw item: two parses of one link cannot both create.
        await this.repository.lockKey(tx, `raw:${parsed.rawId}`)
        if (source.urlKey) await this.repository.lockKey(tx, `url:${source.urlKey}`)

        const link = await this.repository.findRawLink(tx, parsed.rawId)
        const byUrl = source.urlKey ? await this.repository.findByUrlKey(tx, source.urlKey) : undefined
        const existingId = link?.vacancyId ?? byUrl?.id
        const existing = existingId ? await this.repository.lockVacancy(tx, existingId) : undefined

        let result: UpsertResult
        if (existing) {
            const versionAdded = await this.addVersionIfChanged(tx, existing, parsed)
            const version = existing.version + (versionAdded ? 1 : 0)
            result = {
                vacancyId: existing.id,
                version,
                // The raw item's own vacancy is updated; another raw item with the same link met a duplicate.
                outcome: link ? (link.outcome === 'duplicate' ? 'duplicate' : 'updated') : 'duplicate',
                versionAdded,
            }
        } else {
            const created = await this.create(tx, parsed)
            result = {
                vacancyId: created.id,
                version: 1,
                outcome: 'created',
                versionAdded: true,
            }
        }
        if (parsed.applyForm && result.versionAdded)
            await this.repository.putApplyForm(tx, result.vacancyId, parsed.parseId, parsed.applyForm)
        await this.repository.putRawLink(tx, {
            rawId: parsed.rawId,
            vacancyId: result.vacancyId,
            outcome: result.outcome,
            version: result.version,
            addedBy: source.addedBy,
        })
        const current = await this.repository.lockVacancy(tx, result.vacancyId)
        if (!current) throw new Error(`vacancy ${result.vacancyId} is gone`)
        await enqueueEvent(
            tx,
            vacancyUpsertedV1.create({
                aggregateId: result.vacancyId,
                payload: {
                    vacancyId: result.vacancyId,
                    version: result.version,
                    outcome: result.outcome,
                    rawId: parsed.rawId,
                    addedBy: source.addedBy,
                    vacancy: toSummary(current),
                },
            }),
        )
        return result
    }

    private async create(tx: Tx, parsed: Parsed): Promise<VacancyRow> {
        const { source, vacancy: document } = parsed
        const id = uuidv7()
        const columns = columnsOf(document)
        const same = columns.sameKey ? await this.repository.findSame(tx, columns.sameKey, id) : undefined
        const row = await this.repository.insertVacancy(tx, {
            id,
            version: 1,
            url: source.url,
            urlKey: source.urlKey,
            duplicateOf: same?.id ?? null,
            addedBy: source.addedBy,
            sourceKind: source.sourceKind,
            ...columns,
        })
        await this.insertVersion(tx, id, 1, parsed)
        return row
    }

    private async addVersionIfChanged(tx: Tx, existing: VacancyRow, parsed: Parsed): Promise<boolean> {
        const current = await this.repository.findVersion(existing.id, existing.version, tx)
        if (current?.sha256 === documentHash(parsed.vacancy)) return false
        const version = existing.version + 1
        await this.insertVersion(tx, existing.id, version, parsed)
        const columns = columnsOf(parsed.vacancy)
        const same =
            existing.duplicateOf === null && columns.sameKey
                ? await this.repository.findSame(tx, columns.sameKey, existing.id)
                : undefined
        await this.repository.updateVacancy(tx, existing.id, {
            version,
            ...columns,
            ...(same
                ? {
                      duplicateOf: same.id,
                  }
                : {}),
            // A vacancy that came without a link gets the one a later text brought.
            ...(existing.urlKey === null && parsed.source.urlKey
                ? {
                      url: parsed.source.url,
                      urlKey: parsed.source.urlKey,
                  }
                : {}),
        })
        return true
    }

    private async insertVersion(tx: Tx, vacancyId: string, version: number, parsed: Parsed) {
        await this.repository.insertVersion(tx, {
            vacancyId,
            version,
            rawId: parsed.rawId,
            rawRevision: parsed.rawRevision,
            parseId: parsed.parseId,
            formatVersion: parsed.versions.format,
            promptVersion: parsed.versions.prompt,
            model: parsed.versions.model,
            document: parsed.vacancy,
            sha256: documentHash(parsed.vacancy),
            quoteCheck: parsed.quoteCheck,
        })
    }
}
