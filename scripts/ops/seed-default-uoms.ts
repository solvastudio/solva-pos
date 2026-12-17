import { parseArgs } from 'node:util'
import { isUuid } from '~/lib/kernel'
import { seedDefaultUoms } from '~/modules/catalog/public'
import { listTenants } from '~/modules/identity/public'
import { closePools } from '~/server/db'

/** Adds the default units to tenants that miss them (BR-UOM-007). Safe to run more than once. */
async function main(): Promise<number> {
  const { values } = parseArgs({ options: { tenant: { type: 'string' } } })
  if (values.tenant && !isUuid(values.tenant)) {
    process.stderr.write(`Invalid tenant UUID: ${values.tenant}\n`)
    return 1
  }

  // Every tenant, suspended ones included: they can be activated again.
  const op = { platformUserId: 'uom-seed-cli', email: 'uom-seed@localhost' }
  const tenantIds = values.tenant ? [values.tenant] : (await listTenants(op)).map((t) => t.id)

  let failed = 0
  for (const tenantId of tenantIds) {
    try {
      const added = await seedDefaultUoms(tenantId, 'SYSTEM')
      process.stdout.write(`${tenantId} added=${added.join(',') || '-'}\n`)
    } catch (err: unknown) {
      failed += 1
      process.stderr.write(`${tenantId} FAILED ${err instanceof Error ? err.message : String(err)}\n`)
    }
  }
  return failed === 0 ? 0 : 1
}

main()
  .then((code) => {
    process.exitCode = code
  })
  .catch((err: unknown) => {
    process.stderr.write(`Seeding default units failed: ${err instanceof Error ? err.message : String(err)}\n`)
    process.exitCode = 1
  })
  .finally(() => closePools())
