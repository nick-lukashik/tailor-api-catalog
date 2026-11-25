import { VACANCY_FORMAT_VERSION, type Vacancy } from './vacancy-format.js'

/** A document as some format version stored it. */
type Stored = Omit<Vacancy, 'formatVersion' | 'skills'> & {
    formatVersion: number
    skills: (Omit<Vacancy['skills'][number], 'canonical'> & {
        canonical?: string
    })[]
}

/**
 * A stored document in today's format. Format 1 had one spelling of a skill,
 * the dictionary's, so it is `canonical` too. The version's own
 * `formatVersion` (the column) still says which format wrote it.
 */
export function asCurrentFormat(document: Stored): Vacancy {
    if (document.formatVersion === VACANCY_FORMAT_VERSION) return document as Vacancy
    return {
        ...document,
        formatVersion: VACANCY_FORMAT_VERSION,
        skills: document.skills.map(skill => ({
            ...skill,
            canonical: skill.canonical ?? skill.name,
        })),
    }
}
