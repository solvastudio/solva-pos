import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Client } from 'pg'
import { runMigrations } from '../../scripts/db-migrate'
import { DB_WORKERS, testDbUrls } from './db-workers'

/**
 * Recreate one isolated `solva_test_<n>` database per worker and apply all migrations before the `db`
 * test suite runs. Each database is migrated rather than copied from a template: a copy loses the
 * per-database settings the migrations set (session timezone).
 */
export default async function setup(): Promise<void> {
  const adminUrl =
    process.env.TEST_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres'
  const rolesSql = readFileSync(resolve('docker/init-roles.sql'), 'utf8')
  const names = Array.from({ length: DB_WORKERS }, (_, i) => `solva_test_${i + 1}`)

  const admin = new Client({ connectionString: adminUrl })
  await admin.connect()
  try {
    await admin.query(rolesSql)
    for (const name of names) {
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`)
      await admin.query(`CREATE DATABASE ${name} OWNER solva_owner`)
    }
  } finally {
    await admin.end()
  }

  process.env.APP_ENV = process.env.APP_ENV || 'development'
  process.env.BETTER_AUTH_SECRET =
    process.env.BETTER_AUTH_SECRET || 'test-integration-better-auth-secret-32chars'
  process.env.AUTH_COOKIE_SECURE = process.env.AUTH_COOKIE_SECURE || 'false'

  // One at a time: migrations also touch cluster-wide roles, which concurrent runs would collide on.
  for (const name of names) await runMigrations(testDbUrls(name).owner)
}
