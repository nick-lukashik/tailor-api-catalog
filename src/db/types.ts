import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import type { TxOf } from '../common/database/database.js'
import type * as schema from './schema.js'

/** This service's Drizzle handle: `@Inject(DB) db: Db`. */
export type Db = NodePgDatabase<typeof schema>
export type Tx = TxOf<Db>

export type VacancyRow = typeof schema.vacancies.$inferSelect
export type NewVacancy = typeof schema.vacancies.$inferInsert
export type VacancyVersionRow = typeof schema.vacancyVersions.$inferSelect
export type ApplyFormRow = typeof schema.applyForms.$inferSelect
export type RawVacancyRow = typeof schema.rawVacancies.$inferSelect
