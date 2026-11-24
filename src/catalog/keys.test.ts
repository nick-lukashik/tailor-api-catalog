import { describe, expect, it } from 'vitest'
import { companyKey, sameKey, titleKey } from './keys.js'

describe('keys of a soft duplicate', () => {
    it.each([
        [
            'Acme, Inc.',
            'acme',
        ],
        [
            'ACME GmbH',
            'acme',
        ],
        [
            'Example  Labs Ltd',
            'example labs',
        ],
        [
            'Société Générale',
            'societe generale',
        ],
    ])('company %s → %s', (company, key) => {
        expect(companyKey(company)).toBe(key)
    })

    it.each([
        [
            'Senior Backend Engineer (m/f/d)',
            'senior backend engineer',
        ],
        [
            'Full-Stack Engineer – Payments',
            'full stack engineer payments',
        ],
        [
            'C++ / C# Developer',
            'c++ c# developer',
        ],
    ])('title %s → %s', (title, key) => {
        expect(titleKey(title)).toBe(key)
    })

    it('joins company, title, place and the remote mode', () => {
        expect(
            sameKey({
                company: 'Acme Inc',
                title: 'Backend Engineer',
                location: 'Berlin, Germany',
                remote: 'hybrid',
            }),
        ).toBe('acme|backend engineer|berlin germany|hybrid')
    })

    it('is null without a company or a title', () => {
        expect(
            sameKey({
                company: null,
                title: 'Backend Engineer',
                location: null,
                remote: 'remote',
            }),
        ).toBeNull()
        expect(
            sameKey({
                company: 'Acme',
                title: ' ',
                location: null,
                remote: 'remote',
            }),
        ).toBeNull()
    })
})
