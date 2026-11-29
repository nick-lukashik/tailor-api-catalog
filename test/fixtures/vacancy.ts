import { vacancyParsedV1 } from '../../src/catalog/catalog.events.js'
import { uuidv7 } from '../../src/common/ids.js'
import type { Vacancy } from '../../src/contracts/upstream.js'

/** An invented vacancy in the single format. */
export const vacancy = (overrides: Partial<Vacancy> = {}): Vacancy => ({
    formatVersion: 4,
    promptVersion: 4,
    kind: 'specific',
    kindReason: 'One role with concrete requirements.',
    title: 'Senior Backend Engineer',
    company: 'Example Labs',
    companyDescription: 'Example Labs builds tools for logistics teams.',
    seniority: 'senior',
    language: 'en',
    role: 'backend',
    primaryTech: 'TypeScript',
    aiRole: false,
    aiRoleReason: 'A backend role.',
    aiRequirements: false,
    location: 'Berlin',
    remote: 'hybrid',
    regions: [
        'EU',
    ],
    employmentType: 'full-time',
    salary: null,
    requirementItems: [
        {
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
        },
        {
            id: 'R2',
            text: '5+ years of TypeScript in production',
            importance: 'must',
            categories: [
                'BE',
            ],
            technologies: [
                'TypeScript',
            ],
            quote: '5+ years of TypeScript in production',
            families: [],
        },
    ],
    skills: [
        {
            name: 'TypeScript',
            canonical: 'TypeScript',
            required: true,
            kind: 'technology',
            oneOf: null,
            family: null,
        },
        {
            name: 'Postgres',
            canonical: 'PostgreSQL',
            required: true,
            kind: 'technology',
            oneOf: null,
            family: null,
        },
        {
            name: 'Distributed systems',
            canonical: 'Distributed systems',
            required: false,
            kind: 'keyword',
            oneOf: null,
            family: null,
        },
    ],
    requirements: [
        '5+ years of TypeScript in production',
    ],
    responsibilities: [
        'Build the order API',
    ],
    niceToHave: [],
    tags: [
        'logistics',
        'b2b',
    ],
    applyChannels: [
        {
            kind: 'form',
            value: 'The form on the page',
        },
    ],
    summary: 'Example Labs is hiring a senior backend engineer for its order API.',
    warnings: [],
    ...overrides,
})

export const OWNER = '019a5f00-0000-7000-8000-00000000a001'

/** The `parser.vacancy.parsed.v1` event of a raw item, as tailor-api-parser would publish it. */
export const parsedEvent = (
    options: {
        rawId?: string
        rawRevision?: number
        url?: string | null
        addedBy?: string | null
        vacancy?: Partial<Vacancy>
        withForm?: boolean
        /** The prompt version of the parse (the parser's current one is 4 in tests). */
        prompt?: number
    } = {},
) => {
    const rawId = options.rawId ?? uuidv7()
    const url = options.url ?? null
    return vacancyParsedV1.create({
        aggregateId: rawId,
        payload: {
            parseId: uuidv7(),
            rawId,
            rawRevision: options.rawRevision ?? 1,
            source: {
                sourceId: '019a5f00-0000-7000-8000-0000000000c1',
                sourceKind: 'manual',
                addedBy: options.addedBy === undefined ? OWNER : options.addedBy,
                url,
                urlKey: url,
            },
            versions: {
                format: 4,
                prompt: options.prompt ?? 4,
                model: 'test-model',
            },
            vacancy: vacancy(options.vacancy),
            applyForm: options.withForm
                ? {
                      source: 'greenhouse',
                      url,
                      fields: [
                          {
                              key: 'resume',
                              label: 'Resume/CV',
                              type: 'file',
                              required: true,
                          },
                      ],
                  }
                : null,
            quoteCheck: {
                total: 3,
                kept: 2,
                dropped: [
                    {
                        id: 'R3',
                        text: 'A degree',
                        quote: 'A degree is required',
                    },
                ],
            },
        },
    })
}
