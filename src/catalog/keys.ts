import type { Vacancy } from '../vacancy/vacancy-format.js'

const LEGAL_FORMS =
    /\b(inc|incorporated|llc|ltd|limited|gmbh|ag|sa|sas|bv|plc|corp|corporation|co|company|oy|ab|as|pte)\b/g

/** Letters and digits only, lowercased, words separated by one space. */
const words = (value: string) =>
    value
        .normalize('NFKD')
        .replace(/[̀-ͯ]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
        .trim()

/** A company's name to compare: no legal form, no punctuation (`Acme, Inc.` and `ACME` are one). */
export const companyKey = (company: string) => words(words(company).replace(LEGAL_FORMS, ' '))

/** A title to compare: no punctuation, no bracketed remarks about gender (`(m/f/d)`). */
export const titleKey = (title: string) => words(title.replace(/\((?:[mfwdx]\s*\/\s*)+[mfwdx]\)/gi, ' '))

/**
 * The key of a soft duplicate: company and title, the place left out (D-141:
 * boards write one posting's place differently). Two vacancies with the same
 * key under different links are probably one posting on two boards; the newer
 * is linked to the older, never merged. Null without a company or a title:
 * nothing to compare by.
 */
export function sameKey(vacancy: Pick<Vacancy, 'company' | 'title'>): string | null {
    const company = companyKey(vacancy.company ?? '')
    const title = titleKey(vacancy.title ?? '')
    if (!company || !title) return null
    return `${company}|${title}`
}

/** The text the `q` filter looks in. */
export function searchText(vacancy: Vacancy): string {
    return [
        vacancy.title,
        vacancy.company,
        vacancy.companyDescription,
        vacancy.location,
        vacancy.summary,
        vacancy.primaryTech,
        ...vacancy.tags,
        // Both spellings: `Postgres` finds a posting that wrote `PostgreSQL`, and the other way round.
        ...vacancy.skills.flatMap(skill => [
            skill.name,
            skill.canonical,
        ]),
        ...vacancy.requirementItems.map(item => item.text),
        ...vacancy.regions,
    ]
        .filter(Boolean)
        .join('\n')
        .toLowerCase()
}
