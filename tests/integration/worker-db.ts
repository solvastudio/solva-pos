import { selectWorkerDb } from './db-workers'

selectWorkerDb(Number(process.env.VITEST_POOL_ID ?? 1))
