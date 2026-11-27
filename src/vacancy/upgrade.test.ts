import { describe, expect, it } from 'vitest'
import type { Vacancy } from '../contracts/upstream.js'
import { asCurrentFormat } from './upgrade.js'

const base = {
    formatVersion: 1,
    requirementItems: [],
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
            formatVersion: 4,
            skills: [
                {
                    name: 'PostgreSQL',
                    canonical: 'PostgreSQL',
                    required: true,
                    kind: 'technology',
                    oneOf: null,
                    family: null,
                },
            ],
            requirementItems: [],
        })
    })

    it('leaves a format 4 document as it is', () => {
        const current = {
            ...base,
            formatVersion: 4,
            skills: [
                {
                    name: 'Postgres',
                    canonical: 'PostgreSQL',
                    required: true,
                    kind: 'technology',
                    oneOf: null,
                    family: null,
                },
            ],
        } as unknown as Vacancy
        expect(asCurrentFormat(current)).toBe(current)
    })
})
