import { describe, expect, it } from 'vitest'
import { asCurrentFormat } from './upgrade.js'
import type { Vacancy } from './vacancy-format.js'

const base = {
    formatVersion: 1,
    skills: [
        {
            name: 'PostgreSQL',
            required: true,
            kind: 'technology' as const,
        },
    ],
} as unknown as Vacancy

describe('asCurrentFormat', () => {
    it('reads a format 1 skill as its own canonical name', () => {
        expect(asCurrentFormat(base)).toMatchObject({
            formatVersion: 2,
            skills: [
                {
                    name: 'PostgreSQL',
                    canonical: 'PostgreSQL',
                    required: true,
                    kind: 'technology',
                },
            ],
        })
    })

    it('leaves a format 2 document as it is', () => {
        const current = {
            ...base,
            formatVersion: 2,
            skills: [
                {
                    name: 'Postgres',
                    canonical: 'PostgreSQL',
                    required: true,
                    kind: 'technology',
                },
            ],
        } as Vacancy
        expect(asCurrentFormat(current)).toBe(current)
    })
})
