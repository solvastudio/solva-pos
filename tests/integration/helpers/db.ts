import { Client } from 'pg'

/** `worker-db.ts` sets these URLs to the database of the running worker. */
async function connect(envName: 'TEST_OWNER_URL' | 'TEST_APP_URL' | 'TEST_ADMIN_DB_URL'): Promise<Client> {
  const client = new Client({ connectionString: process.env[envName] })
  await client.connect()
  return client
}

export const ownerClient = () => connect('TEST_OWNER_URL')
export const appClient = () => connect('TEST_APP_URL')
export const adminClient = () => connect('TEST_ADMIN_DB_URL')

export async function withClient<T>(
  factory: () => Promise<Client>,
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  const client = await factory()
  try {
    return await fn(client)
  } finally {
    await client.end()
  }
}
