import { readFileSync } from 'node:fs'
import type { OpenAPIObject } from '@nestjs/swagger'
import type { components } from './parser.js'

/*
 * What this service knows of tailor-api-parser: the types generated from its
 * OpenAPI snapshot (`contracts/parser.openapi.json`, `pnpm contracts:pull`,
 * D-180) and, at run time, the snapshot itself for the enums the filters
 * validate and the components this service's own document reuses. No copy
 * of the parser's schemas.
 */

type ParserSchemas = components['schemas']
/** The vacancy in the single format, as the parser makes it. */
export type Vacancy = ParserSchemas['Vacancy']
export type ApplyForm = ParserSchemas['ApplyForm']
export type ApplyField = ParserSchemas['ApplyField']
export type ParserVersions = ParserSchemas['ParserVersions']

type JsonSchema = {
    type?: string
    enum?: (string | number)[]
    nullable?: boolean
    properties?: Record<string, JsonSchema>
    items?: JsonSchema
    $ref?: string
    [key: string]: unknown
}

export type OpenApiDocument = {
    components?: {
        schemas?: Record<string, JsonSchema>
    }
    [key: string]: unknown
}

/** An upstream's snapshot, from src/contracts or dist/contracts alike. */
export const contractOf = (service: string): OpenApiDocument =>
    JSON.parse(readFileSync(new URL(`../../contracts/${service}.openapi.json`, import.meta.url), 'utf8'))

export const parserContract = contractOf('parser')

/** The values of an enum property of an upstream component. */
export function enumOf(
    document: OpenApiDocument,
    schema: string,
    property: string,
): [
    string,
    ...string[],
] {
    const values = document.components?.schemas?.[schema]?.properties?.[property]?.enum
    if (!values?.length) throw new Error(`no enum ${schema}.${property} in the contract`)
    return values as [
        string,
        ...string[],
    ]
}

/** The parser's enums this service filters by. */
export const vacancyKinds = enumOf(parserContract, 'Vacancy', 'kind') as [
    Vacancy['kind'],
    ...Vacancy['kind'][],
]
export const roles = enumOf(parserContract, 'Vacancy', 'role') as [
    Vacancy['role'],
    ...Vacancy['role'][],
]
export const remoteModes = enumOf(parserContract, 'Vacancy', 'remote') as [
    Vacancy['remote'],
    ...Vacancy['remote'][],
]
export const applyFormSources = enumOf(parserContract, 'ApplyForm', 'source') as [
    ApplyForm['source'],
    ...ApplyForm['source'][],
]
export type ApplyFormSource = ApplyForm['source']

/**
 * This service's document with the upstream's components in place of the
 * placeholders of the same name (`upstreamPlaceholder`), and every component
 * they refer to.
 */
export function withUpstreamComponents<T extends OpenApiDocument>(
    document: T,
    upstream: OpenApiDocument,
    names: string[],
): T {
    const source = upstream.components?.schemas ?? {}
    const target = {
        ...(document.components?.schemas ?? {}),
    }
    const pending = [
        ...names,
    ]
    const done = new Set<string>()
    while (pending.length) {
        const name = pending.pop() as string
        if (done.has(name)) continue
        done.add(name)
        const schema = source[name]
        if (!schema) throw new Error(`no component ${name} in the upstream contract`)
        target[name] = schema
        for (const [, ref] of JSON.stringify(schema).matchAll(/"#\/components\/schemas\/([^"]+)"/g))
            if (ref) pending.push(ref)
    }
    return {
        ...document,
        components: {
            ...document.components,
            schemas: target,
        },
    }
}

/** The vacancy format the parser makes now; a stored document of an older one is read as this (`upgrade.ts`). */
export const VACANCY_FORMAT_VERSION = (
    parserContract.components?.schemas?.Vacancy?.properties?.formatVersion?.enum as unknown as number[] | undefined
)?.[0] as Vacancy['formatVersion']

/** This service's OpenAPI document with the parser's `Vacancy` and `ApplyField` in place of the placeholders. */
export const withParserComponents = (document: OpenAPIObject): OpenAPIObject =>
    withUpstreamComponents(document as unknown as OpenApiDocument, parserContract, [
        'Vacancy',
        'ApplyField',
    ]) as unknown as OpenAPIObject
