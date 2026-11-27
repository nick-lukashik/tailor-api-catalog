import { Inject, Injectable, Logger } from '@nestjs/common'
import type { ConfigType } from '@nestjs/config'
import { z } from 'zod'
import { parserConfig } from '../config/config.js'
import type { ParserVersions } from '../contracts/upstream.js'

/** One request to tailor-api-parser. */
const PARSER_TIMEOUT_MS = 3_000
/** The versions change with a release of the parser: a pod asks again after this. */
const CACHE_MS = 60_000

/** The fields of `GET /api/v1/internal/versions` this service reads, checked at run time. */
const versionsSchema = z.looseObject({
    promptVersion: z.number().int(),
    formatVersion: z.number().int(),
})

/**
 * The parser's current versions (D-175), cached for a minute. While the parser
 * does not answer, the last answer stands; without one the card says nothing
 * is stale rather than failing (a degradable dependency).
 */
@Injectable()
export class ParserClient {
    private readonly logger = new Logger(ParserClient.name)
    private cached?: {
        at: number
        versions: ParserVersions
    }

    constructor(@Inject(parserConfig.KEY) private readonly config: ConfigType<typeof parserConfig>) {}

    async versions(): Promise<ParserVersions | undefined> {
        if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.versions
        try {
            const response = await fetch(`${this.config.url}/api/v1/internal/versions`, {
                headers: {
                    authorization: `Bearer ${this.config.token}`,
                    accept: 'application/json',
                },
                signal: AbortSignal.timeout(PARSER_TIMEOUT_MS),
            })
            const body = await response.json().catch(() => undefined)
            if (!response.ok || !versionsSchema.safeParse(body).success) throw new Error(`status ${response.status}`)
            this.cached = {
                at: Date.now(),
                versions: body as ParserVersions,
            }
            return this.cached.versions
        } catch {
            this.logger.warn({}, 'Parser versions unavailable: the last known ones stand')
            return this.cached?.versions
        }
    }
}

/** A parse is stale when the parser makes a newer prompt or format now (D-175). */
export const parseStale = (
    parse: {
        promptVersion: number
        formatVersion: number
    },
    current: ParserVersions | undefined,
) => Boolean(current && (parse.promptVersion < current.promptVersion || parse.formatVersion < current.formatVersion))
