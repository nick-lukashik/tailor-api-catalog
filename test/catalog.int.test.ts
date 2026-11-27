import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { uuidv7 } from '../src/common/ids.js'
import { OWNER, parsedEvent } from './fixtures/vacancy.js'
import { eventually, INTERNAL_TOKEN, startApp, type TestApp } from './harness.js'

type Link = {
    rawId: string
    vacancyId: string
    outcome: string
    version: number
    similarTo: string | null
}

describe('the base of vacancies', () => {
    let t: TestApp

    beforeAll(async () => {
        t = await startApp()
    })
    afterAll(async () => {
        await t?.close()
    })
    beforeEach(async () => {
        await t.db.execute(sql`truncate raw_vacancies, apply_forms, vacancy_versions, vacancies cascade`)
    })

    const get = async (path: string) => (await t.as()).get(path)
    /** Publishes the event and waits until the raw item is linked at `version` with `outcome`. */
    const deliver = async (event: ReturnType<typeof parsedEvent>, expected?: Partial<Link>) => {
        await t.bus.publish(event)
        return eventually(async () => {
            const res = await get(`/api/v1/vacancies/by-raw?rawIds=${event.payload.rawId}`)
            const link = res.body.items[0] as Link | undefined
            if (!link) return undefined
            if (expected && Object.entries(expected).some(([key, value]) => link[key as keyof Link] !== value))
                return undefined
            return link
        })
    }
    const upserted = (vacancyId: string, outcome: string) =>
        t.events.next(
            event =>
                event.type === 'catalog.vacancy.upserted.v1'
                && event.aggregateId === vacancyId
                && (
                    event.payload as {
                        outcome: string
                    }
                ).outcome === outcome,
        )

    it('stores a parsed vacancy as version 1 with its apply form, and announces it', async () => {
        const event = parsedEvent({
            url: 'https://boards.greenhouse.io/examplelabs/jobs/1',
            withForm: true,
        })
        const link = await deliver(event)
        expect(link).toMatchObject({
            outcome: 'created',
            version: 1,
            similarTo: null,
        })
        const card = (await get(`/api/v1/vacancies/${link.vacancyId}`)).body
        expect(card.vacancy).toMatchObject({
            id: link.vacancyId,
            state: 'open',
            version: 1,
            url: 'https://boards.greenhouse.io/examplelabs/jobs/1',
            title: 'Senior Backend Engineer',
            company: 'Example Labs',
            role: 'backend',
            primaryTech: 'TypeScript',
            aiRequirements: false,
            tags: [
                'logistics',
                'b2b',
            ],
            technologies: [
                'TypeScript',
                'PostgreSQL',
            ],
            duplicateOf: null,
        })
        expect(card.document).toEqual(event.payload.vacancy)
        expect(card.document.requirementItems[0]).toEqual({
            id: 'R1',
            text: 'Build the order API in Node.js and PostgreSQL',
            importance: 'responsibility',
            categories: [
                'BE',
            ],
            technologies: [
                'Node.js',
                'PostgreSQL',
            ],
            quote: 'Build the order API in Node.js and Postgres',
            families: [],
        })
        expect(card.source).toMatchObject({
            version: 1,
            rawId: event.payload.rawId,
            rawRevision: 1,
            parseId: event.payload.parseId,
            promptVersion: 4,
            model: 'test-model',
        })
        expect(card.quoteCheck).toEqual(event.payload.quoteCheck)
        expect(card.applyForm).toMatchObject({
            source: 'greenhouse',
            fields: [
                {
                    key: 'resume',
                },
            ],
        })
        expect(card.versions).toHaveLength(1)
        expect(card.duplicates).toEqual([])

        expect(await upserted(link.vacancyId, 'created')).toMatchObject({
            producer: 'tailor-catalog',
            payload: {
                vacancyId: link.vacancyId,
                version: 1,
                rawId: event.payload.rawId,
                addedBy: OWNER,
                // The summary travels with the event, so a consumer keeps its copy without asking.
                vacancy: card.vacancy,
            },
        })
    })

    it('gives the card to another service with the service token, and nothing without it', async () => {
        const link = await deliver(parsedEvent())
        const path = `/api/v1/internal/vacancies/${link.vacancyId}`
        const card = await t.http().get(path).set('authorization', `Bearer ${INTERNAL_TOKEN}`)
        expect(card.status).toBe(200)
        expect(card.body.vacancy.id).toBe(link.vacancyId)
        // Parsed by the parser's current versions: not stale (D-175).
        expect(card.body.parse).toEqual({
            promptVersion: 4,
            formatVersion: 4,
            stale: false,
        })
        expect(card.body.document.skills[1]).toEqual({
            name: 'Postgres',
            canonical: 'PostgreSQL',
            required: true,
            kind: 'technology',
            oneOf: null,
            family: null,
        })
        expect((await t.http().get(path)).status).toBe(401)
        expect((await (await t.as()).get(path)).status).toBe(401)
        expect(
            (await t.http().get('/api/v1/internal/vacancies/7').set('authorization', `Bearer ${INTERNAL_TOKEN}`))
                .status,
        ).toBe(404)
    })

    it('handles a redelivered event once', async () => {
        const event = parsedEvent()
        const link = await deliver(event)
        await t.bus.publish(event)
        await t.bus.publish(parsedEvent())
        await eventually(async () => ((await get('/api/v1/vacancies')).body.items.length === 2 ? true : undefined))
        const versions = await t.db.execute(sql`select 1 from vacancy_versions where vacancy_id = ${link.vacancyId}`)
        expect(versions.rows).toHaveLength(1)
    })

    it('adds a version when the same raw item is parsed again with another result, and none when it is the same', async () => {
        const rawId = uuidv7()
        const first = await deliver(
            parsedEvent({
                rawId,
            }),
        )
        const same = await deliver(
            parsedEvent({
                rawId,
            }),
            {
                outcome: 'updated',
            },
        )
        expect(same).toMatchObject({
            vacancyId: first.vacancyId,
            version: 1,
        })
        const changed = await deliver(
            parsedEvent({
                rawId,
                rawRevision: 2,
                vacancy: {
                    title: 'Staff Backend Engineer',
                    seniority: 'staff',
                },
            }),
            {
                version: 2,
            },
        )
        expect(changed.outcome).toBe('updated')
        const card = (await get(`/api/v1/vacancies/${first.vacancyId}`)).body
        expect(card.vacancy).toMatchObject({
            version: 2,
            title: 'Staff Backend Engineer',
        })
        expect(
            card.versions.map((version: { version: number; rawRevision: number }) => [
                version.version,
                version.rawRevision,
            ]),
        ).toEqual([
            [
                2,
                2,
            ],
            [
                1,
                1,
            ],
        ])
        const old = await get(`/api/v1/vacancies/${first.vacancyId}/versions/1`)
        expect(old.body.document.title).toBe('Senior Backend Engineer')
        expect((await get(`/api/v1/vacancies/${first.vacancyId}/versions/9`)).status).toBe(404)
    })

    it('treats another raw item with the same link as the vacancy it already has', async () => {
        const url = 'https://jobs.ashbyhq.com/examplelabs/0b9e5c4e-1111-4a2b-9c3d-000000000001'
        const first = await deliver(
            parsedEvent({
                url,
            }),
        )
        const again = await deliver(
            parsedEvent({
                url,
                addedBy: '019a5f00-0000-7000-8000-00000000b002',
            }),
        )
        expect(again).toMatchObject({
            vacancyId: first.vacancyId,
            outcome: 'duplicate',
            version: 1,
        })
        expect((await get('/api/v1/vacancies')).body.items).toHaveLength(1)
        expect(await upserted(first.vacancyId, 'duplicate')).toMatchObject({
            payload: {
                rawId: again.rawId,
                addedBy: '019a5f00-0000-7000-8000-00000000b002',
            },
        })
    })

    it('links a vacancy with the same company and title under another link as a soft duplicate, whatever its place', async () => {
        const first = await deliver(
            parsedEvent({
                url: 'https://jobs.lever.co/examplelabs/5ac21346-8e0c-4494-8e7a-3eb92ff77902',
            }),
        )
        const second = await deliver(
            parsedEvent({
                url: 'https://examplelabs.example.com/careers/senior-backend-engineer',
                vacancy: {
                    company: 'Example Labs, Inc.',
                    title: 'Senior Backend Engineer (m/f/d)',
                    location: 'Lisbon',
                    remote: 'hybrid',
                    summary: 'The same role on the company site.',
                },
            }),
        )
        expect(second.vacancyId).not.toBe(first.vacancyId)
        expect(second).toMatchObject({
            outcome: 'created',
            similarTo: first.vacancyId,
        })
        const other = await deliver(
            parsedEvent({
                vacancy: {
                    title: 'Staff Backend Engineer',
                },
            }),
        )
        expect(other.similarTo).toBeNull()

        const original = (await get(`/api/v1/vacancies/${first.vacancyId}`)).body
        expect(original.duplicates.map((entry: { id: string }) => entry.id)).toEqual([
            second.vacancyId,
        ])
        const copy = (await get(`/api/v1/vacancies/${second.vacancyId}`)).body
        expect(copy.vacancy.duplicateOf).toBe(first.vacancyId)
        expect(copy.duplicates[0].id).toBe(first.vacancyId)
        // Linked, not merged: each keeps its own document.
        expect(copy.document.location).toBe('Lisbon')

        const withoutDuplicates = (await get('/api/v1/vacancies?duplicates=false')).body.items
        expect(withoutDuplicates.map((entry: { id: string }) => entry.id)).toEqual([
            other.vacancyId,
            first.vacancyId,
        ])
    })

    it('links a vacancy to an older one when a new parse brings the same company and title', async () => {
        const older = await deliver(parsedEvent())
        const firstParse = parsedEvent({
            vacancy: {
                title: 'Backend Engineer, Orders',
            },
        })
        const newer = await deliver(firstParse)
        expect(newer.similarTo).toBeNull()
        const again = parsedEvent({
            rawId: firstParse.payload.rawId,
            url: firstParse.payload.source.url,
        })
        await deliver(again, {
            version: 2,
        })
        const card = (await get(`/api/v1/vacancies/${newer.vacancyId}`)).body
        expect(card.vacancy.duplicateOf).toBe(older.vacancyId)
        // The older one never points at the newer.
        expect((await get(`/api/v1/vacancies/${older.vacancyId}`)).body.vacancy.duplicateOf).toBeNull()
    })

    it('counts a technology by its dictionary name and finds it by either spelling', async () => {
        const link = await deliver(parsedEvent())
        expect((await get(`/api/v1/vacancies/${link.vacancyId}`)).body.vacancy.technologies).toEqual([
            'TypeScript',
            'PostgreSQL',
        ])
        for (const q of [
            'postgres',
            'postgresql',
        ])
            expect((await get(`/api/v1/vacancies?q=${q}`)).body.items.map((entry: { id: string }) => entry.id)).toEqual(
                [
                    link.vacancyId,
                ],
            )
    })

    it('filters, searches and pages the list', async () => {
        const backend = await deliver(parsedEvent())
        const ai = await deliver(
            parsedEvent({
                vacancy: {
                    title: 'AI Engineer',
                    company: 'Robo Works',
                    role: 'ai',
                    primaryTech: 'Python',
                    aiRole: true,
                    aiRequirements: true,
                    remote: 'remote',
                    location: 'Remote, Europe',
                    tags: [
                        'devtools',
                        'b2b',
                    ],
                    summary: 'Build agents on top of LangGraph.',
                },
            }),
        )
        const general = await deliver(
            parsedEvent({
                vacancy: {
                    title: null,
                    company: 'Open Door',
                    kind: 'general',
                    role: 'other',
                    primaryTech: null,
                    requirementItems: [],
                    tags: [],
                    remote: 'unknown',
                    location: null,
                },
            }),
        )
        const ids = async (query: string) =>
            (await get(`/api/v1/vacancies${query}`)).body.items.map((entry: { id: string }) => entry.id)

        expect(await ids('')).toEqual([
            general.vacancyId,
            ai.vacancyId,
            backend.vacancyId,
        ])
        expect(await ids('?kind=general')).toEqual([
            general.vacancyId,
        ])
        expect(await ids('?role=ai,backend')).toEqual([
            ai.vacancyId,
            backend.vacancyId,
        ])
        expect(await ids('?primaryTech=python')).toEqual([
            ai.vacancyId,
        ])
        expect(await ids('?tags=b2b')).toEqual([
            ai.vacancyId,
            backend.vacancyId,
        ])
        expect(await ids('?tags=b2b,devtools')).toEqual([
            ai.vacancyId,
        ])
        expect(await ids('?remote=remote')).toEqual([
            ai.vacancyId,
        ])
        expect(await ids('?location=europe')).toEqual([
            ai.vacancyId,
        ])
        expect(await ids('?aiRequirements=true')).toEqual([
            ai.vacancyId,
        ])
        expect(await ids('?aiRequirements=false&kind=specific')).toEqual([
            backend.vacancyId,
        ])
        expect(await ids('?q=langgraph%20agents')).toEqual([
            ai.vacancyId,
        ])
        expect(await ids('?q=node.js%20order')).toEqual([
            ai.vacancyId,
            backend.vacancyId,
        ])
        expect(await ids('?q=ROBO')).toEqual([
            ai.vacancyId,
        ])
        expect(await ids('?q=100%25')).toEqual([])

        const firstPage = (await get('/api/v1/vacancies?limit=2')).body
        expect(firstPage.items).toHaveLength(2)
        expect(firstPage.total).toBe(3)
        expect((await get('/api/v1/vacancies?tags=b2b&limit=1')).body.total).toBe(2)
        expect(firstPage.nextCursor).toEqual(expect.any(String))
        const secondPage = (await get(`/api/v1/vacancies?limit=2&cursor=${firstPage.nextCursor}`)).body
        expect(secondPage.items.map((entry: { id: string }) => entry.id)).toEqual([
            backend.vacancyId,
        ])
        expect(secondPage.nextCursor).toBeNull()

        for (const bad of [
            '?role=wizard',
            '?limit=0',
            '?cursor=nonsense',
            '?aiRequirements=maybe',
        ])
            expect((await get(`/api/v1/vacancies${bad}`)).status).toBe(400)

        const facets = (await get('/api/v1/vacancies/facets')).body
        expect(facets.total).toBe(3)
        expect(facets.tags[0]).toEqual({
            value: 'b2b',
            count: 2,
        })
        expect(facets.primaryTech).toEqual([
            {
                value: 'Python',
                count: 1,
            },
            {
                value: 'TypeScript',
                count: 1,
            },
        ])
        expect(facets.kind).toEqual([
            {
                value: 'specific',
                count: 2,
            },
            {
                value: 'general',
                count: 1,
            },
        ])
        expect(facets.aiRequirements).toEqual([
            {
                value: 'false',
                count: 2,
            },
            {
                value: 'true',
                count: 1,
            },
        ])

        // Facets count within the other filters; a facet's own filter leaves its other values in view.
        const b2b = (await get('/api/v1/vacancies/facets?tags=b2b&primaryTech=python')).body
        expect(b2b.total).toBe(1)
        expect(b2b.primaryTech).toEqual([
            {
                value: 'Python',
                count: 1,
            },
            {
                value: 'TypeScript',
                count: 1,
            },
        ])
        expect(b2b.kind).toEqual([
            {
                value: 'specific',
                count: 1,
            },
        ])
        expect((await get('/api/v1/vacancies/facets?role=wizard')).status).toBe(400)
    })

    it('closes a vacancy, hides it from the default list, announces it, and opens it again', async () => {
        const link = await deliver(parsedEvent())
        const closed = await (await t.as()).post(`/api/v1/vacancies/${link.vacancyId}/close`)
        expect(closed.status).toBe(200)
        expect(closed.body.state).toBe('closed')
        expect(closed.body.closedAt).toEqual(expect.any(String))
        expect(
            await t.events.next(
                event => event.type === 'catalog.vacancy.closed.v1' && event.aggregateId === link.vacancyId,
            ),
        ).toMatchObject({
            payload: {
                vacancyId: link.vacancyId,
            },
        })
        expect((await get('/api/v1/vacancies')).body.items).toEqual([])
        expect((await get('/api/v1/vacancies?state=closed')).body.items).toHaveLength(1)
        expect((await get('/api/v1/vacancies?state=all')).body.items).toHaveLength(1)
        // Closing twice announces once.
        await (await t.as()).post(`/api/v1/vacancies/${link.vacancyId}/close`)
        expect(t.events.seen().filter(event => event.type === 'catalog.vacancy.closed.v1')).toHaveLength(1)

        const reopened = await (await t.as()).post(`/api/v1/vacancies/${link.vacancyId}/reopen`)
        expect(reopened.body).toMatchObject({
            state: 'open',
            closedAt: null,
        })
        await upserted(link.vacancyId, 'reopened')
        expect((await (await t.as()).post(`/api/v1/vacancies/${uuidv7()}/close`)).status).toBe(404)
        expect((await get('/api/v1/vacancies/not-an-id')).status).toBe(404)
    })

    it('sends an event that is not the contract to the dead letters, without stopping the queue', async () => {
        const broken = parsedEvent()
        await t.bus.publish({
            ...broken,
            payload: {
                ...broken.payload,
                vacancy: {
                    title: 'Not the format',
                },
            },
        })
        const link = await deliver(parsedEvent())
        expect(link.outcome).toBe('created')
        expect((await get(`/api/v1/vacancies/by-raw?rawIds=${broken.payload.rawId}`)).body.items).toEqual([])
    })

    it('marks the parse stale when the parser makes a newer prompt, and reparses nothing by itself (D-175)', async () => {
        const link = await deliver(
            parsedEvent({
                prompt: 3,
            }),
        )
        const path = `/api/v1/internal/vacancies/${link.vacancyId}`
        const card = await t.http().get(path).set('authorization', `Bearer ${INTERNAL_TOKEN}`)
        expect(card.body.parse).toEqual({
            promptVersion: 3,
            formatVersion: 4,
            stale: true,
        })
        // Still one version: the catalog only says so.
        expect(card.body.versions).toHaveLength(1)
    })
})
