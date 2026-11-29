import { Inject, Injectable } from '@nestjs/common'
import { and, arrayContains, desc, eq, inArray, isNull, lt, ne, or, type SQL, sql } from 'drizzle-orm'
import { DB } from '../common/database/database.js'
import { applyForms, rawVacancies, vacancies, vacancyVersions } from '../db/schema.js'
import type { ApplyFormRow, Db, NewVacancy, RawVacancyRow, Tx, VacancyRow, VacancyVersionRow } from '../db/types.js'
import type { ApplyForm } from '../vacancy/apply-form.js'
import type { VacancyFilters, VacancyListQuery } from './catalog.schemas.js'

type Executor = Db | Tx

/** Characters that mean something to LIKE, taken literally. */
const like = (value: string) => `%${value.toLowerCase().replace(/[\\%_]/g, match => `\\${match}`)}%`

/** SQL of vacancies, their versions, apply forms and the raw items that led to them. */
@Injectable()
export class CatalogRepository {
    constructor(@Inject(DB) private readonly db: Db) {}

    // Writes, each inside the consumer's or the request's transaction.

    /** Serializes upserts that could create the same vacancy: one lock per link or per raw item. */
    async lockKey(tx: Tx, key: string) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
    }

    async findRawLink(tx: Executor, rawId: string): Promise<RawVacancyRow | undefined> {
        const [row] = await tx.select().from(rawVacancies).where(eq(rawVacancies.rawId, rawId))
        return row
    }

    async findByUrlKey(tx: Executor, urlKey: string): Promise<VacancyRow | undefined> {
        const [row] = await tx.select().from(vacancies).where(eq(vacancies.urlKey, urlKey))
        return row
    }

    /** The oldest open vacancy with the same company, title and place. */
    /** The oldest vacancy with this key that is older than `thanId` and points at no other. */
    async findSame(tx: Executor, sameKey: string, thanId: string): Promise<VacancyRow | undefined> {
        const [row] = await tx
            .select()
            .from(vacancies)
            .where(and(eq(vacancies.sameKey, sameKey), lt(vacancies.id, thanId), isNull(vacancies.duplicateOf)))
            .orderBy(vacancies.id)
            .limit(1)
        return row
    }

    async lockVacancy(tx: Tx, id: string): Promise<VacancyRow | undefined> {
        const [row] = await tx.select().from(vacancies).where(eq(vacancies.id, id)).for('update')
        return row
    }

    async insertVacancy(tx: Tx, vacancy: NewVacancy): Promise<VacancyRow> {
        const [row] = await tx.insert(vacancies).values(vacancy).returning()
        if (!row) throw new Error('vacancy was not created')
        return row
    }

    async updateVacancy(tx: Tx, id: string, values: Partial<NewVacancy>): Promise<VacancyRow> {
        const [row] = await tx
            .update(vacancies)
            .set({
                ...values,
                updatedAt: new Date(),
            })
            .where(eq(vacancies.id, id))
            .returning()
        if (!row) throw new Error('vacancy is gone')
        return row
    }

    async insertVersion(tx: Tx, version: typeof vacancyVersions.$inferInsert) {
        await tx.insert(vacancyVersions).values(version)
    }

    async putApplyForm(tx: Tx, vacancyId: string, parseId: string, form: ApplyForm) {
        const values = {
            source: form.source,
            url: form.url,
            fields: form.fields,
            parseId,
            updatedAt: new Date(),
        }
        await tx
            .insert(applyForms)
            .values({
                vacancyId,
                ...values,
            })
            .onConflictDoUpdate({
                target: applyForms.vacancyId,
                set: values,
            })
    }

    async putRawLink(
        tx: Tx,
        link: {
            rawId: string
            vacancyId: string
            outcome: 'created' | 'updated' | 'duplicate'
            version: number
            addedBy: string | null
        },
    ) {
        await tx
            .insert(rawVacancies)
            .values(link)
            .onConflictDoUpdate({
                target: rawVacancies.rawId,
                set: {
                    outcome: link.outcome,
                    version: link.version,
                    updatedAt: new Date(),
                },
            })
    }

    // Reads.

    async find(id: string): Promise<VacancyRow | undefined> {
        const [row] = await this.db.select().from(vacancies).where(eq(vacancies.id, id))
        return row
    }

    async findVersion(
        vacancyId: string,
        version: number,
        tx: Executor = this.db,
    ): Promise<VacancyVersionRow | undefined> {
        const [row] = await tx
            .select()
            .from(vacancyVersions)
            .where(and(eq(vacancyVersions.vacancyId, vacancyId), eq(vacancyVersions.version, version)))
        return row
    }

    versionsOf(vacancyId: string): Promise<Omit<VacancyVersionRow, 'document' | 'quoteCheck'>[]> {
        return this.db
            .select({
                vacancyId: vacancyVersions.vacancyId,
                version: vacancyVersions.version,
                rawId: vacancyVersions.rawId,
                rawRevision: vacancyVersions.rawRevision,
                parseId: vacancyVersions.parseId,
                formatVersion: vacancyVersions.formatVersion,
                promptVersion: vacancyVersions.promptVersion,
                model: vacancyVersions.model,
                sha256: vacancyVersions.sha256,
                createdAt: vacancyVersions.createdAt,
            })
            .from(vacancyVersions)
            .where(eq(vacancyVersions.vacancyId, vacancyId))
            .orderBy(desc(vacancyVersions.version))
    }

    async applyFormOf(vacancyId: string): Promise<ApplyFormRow | undefined> {
        const [row] = await this.db.select().from(applyForms).where(eq(applyForms.vacancyId, vacancyId))
        return row
    }

    /** The vacancy this one is a duplicate of, and those that are duplicates of it. */
    linkedTo(vacancy: VacancyRow): Promise<VacancyRow[]> {
        return this.db
            .select()
            .from(vacancies)
            .where(
                or(
                    eq(vacancies.duplicateOf, vacancy.id),
                    ...(vacancy.duplicateOf
                        ? [
                              eq(vacancies.id, vacancy.duplicateOf),
                          ]
                        : []),
                ),
            )
            .orderBy(vacancies.id)
    }

    findMany(ids: string[]): Promise<VacancyRow[]> {
        if (ids.length === 0) return Promise.resolve([])
        return this.db.select().from(vacancies).where(inArray(vacancies.id, ids))
    }

    rawLinks(rawIds: string[]): Promise<RawVacancyRow[]> {
        return this.db.select().from(rawVacancies).where(inArray(rawVacancies.rawId, rawIds))
    }

    /**
     * The conditions of the list's filters. `except` leaves one filter out: a
     * facet counts its own values among what the other filters select, so a
     * chosen role still shows how many the other roles have.
     */
    private filters(query: VacancyFilters, except?: keyof VacancyFilters): SQL[] {
        const on = (key: keyof VacancyFilters) => key !== except && query[key] !== undefined
        const where: SQL[] = []
        if (query.state !== 'all') where.push(eq(vacancies.state, query.state))
        if (on('kind') && query.kind) where.push(eq(vacancies.kind, query.kind))
        if (on('role') && query.role) where.push(inArray(vacancies.role, query.role))
        if (on('primaryTech') && query.primaryTech)
            where.push(
                inArray(
                    sql`lower(${vacancies.primaryTech})`,
                    query.primaryTech.map(value => value.toLowerCase()),
                ),
            )
        if (on('tags') && query.tags)
            where.push(
                arrayContains(
                    vacancies.tags,
                    query.tags.map(tag => tag.toLowerCase()),
                ),
            )
        if (on('remote') && query.remote) where.push(inArray(vacancies.remote, query.remote))
        if (on('location') && query.location)
            where.push(sql`lower(coalesce(${vacancies.location}, '')) like ${like(query.location)}`)
        if (on('aiRequirements') && query.aiRequirements)
            where.push(eq(vacancies.aiRequirements, query.aiRequirements === 'true'))
        if (query.duplicates === 'false') where.push(isNull(vacancies.duplicateOf))
        if (query.q)
            for (const word of query.q.split(/\s+/).filter(Boolean).slice(0, 10))
                where.push(sql`${vacancies.searchText} like ${like(word)}`)
        return where
    }

    /** One page, newest first; `after` is the id of the last vacancy of the page before. */
    list(query: VacancyListQuery, after: string | undefined): Promise<VacancyRow[]> {
        const where = this.filters(query)
        if (after) where.push(lt(vacancies.id, after))
        return this.db
            .select()
            .from(vacancies)
            .where(and(...where))
            .orderBy(desc(vacancies.id))
            .limit(query.limit + 1)
    }

    /** How many vacancies the filters select, on every page. */
    async count(query: VacancyFilters): Promise<number> {
        const [row] = await this.db
            .select({
                count: sql<number>`count(*)::int`,
            })
            .from(vacancies)
            .where(and(...this.filters(query)))
        return row?.count ?? 0
    }

    /** How many of the vacancies `where` selects have each value of a column, most frequent first. */
    private async counts(
        column: SQL,
        where: SQL[],
    ): Promise<
        {
            value: string
            count: number
        }[]
    > {
        const result = await this.db.execute<{
            value: string
            count: number
        }>(sql`
            select value, count(*)::int as count
              from (select ${column} as value from vacancies where ${and(...where) ?? sql`true`}) as v
             where value is not null
             group by value
             order by count desc, value
             limit 100`)
        return result.rows
    }

    async facets(query: VacancyFilters) {
        const [kind, roles, primaryTech, tags, remote, location, aiRequirements, total] = await Promise.all([
            this.counts(sql`kind`, this.filters(query, 'kind')),
            this.counts(sql`role`, this.filters(query, 'role')),
            this.counts(sql`primary_tech`, this.filters(query, 'primaryTech')),
            this.counts(sql`unnest(tags)`, this.filters(query, 'tags')),
            this.counts(sql`remote`, this.filters(query, 'remote')),
            this.counts(sql`location`, this.filters(query, 'location')),
            this.counts(sql`ai_requirements::text`, this.filters(query, 'aiRequirements')),
            this.count(query),
        ])
        return {
            kind,
            roles,
            primaryTech,
            tags,
            remote,
            location,
            aiRequirements,
            total,
        }
    }
}
