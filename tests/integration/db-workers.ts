/** Test files run in parallel, one database per worker, so they never see each other's rows or locks. */
export const DB_WORKERS = 4

export function testDbUrls(dbName: string): { owner: string; app: string; admin: string } {
  const admin = new URL(process.env.TEST_ADMIN_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres')
  // `localhost` makes Node try ::1 first and then 127.0.0.1; with several workers opening connections
  // that intermittently failed on Windows with EADDRINUSE.
  if (admin.hostname === 'localhost' || !admin.hostname) admin.hostname = '127.0.0.1'
  const host = admin.hostname
  const port = admin.port || '5432'
  admin.pathname = `/${dbName}`
  return {
    owner: `postgres://solva_owner:solva_owner_dev@${host}:${port}/${dbName}`,
    app: `postgres://solva_app_login:solva_app_dev@${host}:${port}/${dbName}`,
    admin: admin.toString(),
  }
}

/** Points this process at the database of the given worker (1-based, as `VITEST_POOL_ID`). */
export function selectWorkerDb(worker: number): void {
  const urls = testDbUrls(`solva_test_${worker}`)
  process.env.TEST_OWNER_URL = urls.owner
  process.env.TEST_APP_URL = urls.app
  process.env.TEST_ADMIN_DB_URL = urls.admin
  process.env.DATABASE_URL = urls.app
  process.env.DATABASE_OWNER_URL = urls.owner
}
