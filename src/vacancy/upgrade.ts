import { VACANCY_FORMAT_VERSION, type Vacancy } from '../contracts/upstream.js'

/** A document as some format version stored it. */
type Stored = Omit<Vacancy, 'formatVersion' | 'skills' | 'requirementItems'> & {
    formatVersion: number
    skills: (Omit<Vacancy['skills'][number], 'canonical' | 'oneOf' | 'family'> & {
        canonical?: string
        oneOf?: string | null
        family?: string | null
    })[]
    requirementItems: (Omit<Vacancy['requirementItems'][number], 'families'> & {
        families?: Vacancy['requirementItems'][number]['families']
    })[]
}

/**
 * A stored document in today's format. Format 1 had one spelling of a skill,
 * the dictionary's, so it is `canonical` too; formats 1 and 2 had no groups of
 * alternatives, so every skill is asked by itself (`oneOf: null`); formats 1
 * to 3 had no families (D-164): none until it is parsed again. The version's
 * own `formatVersion` (the column) still says which format wrote it.
 */
export function asCurrentFormat(document: Stored): Vacancy {
    if (document.formatVersion === VACANCY_FORMAT_VERSION) return document as Vacancy
    return {
        ...document,
        formatVersion: VACANCY_FORMAT_VERSION,
        skills: document.skills.map(skill => ({
            ...skill,
            canonical: skill.canonical ?? skill.name,
            oneOf: skill.oneOf ?? null,
            family: skill.family ?? null,
        })),
        requirementItems: document.requirementItems.map(item => ({
            ...item,
            families: item.families ?? [],
        })),
    }
}
