import { readFileSync } from 'node:fs'
import { createIdentitySqlite } from './identity-sqlite'
export const firebaseMigration = '0014_add_firebase_auth.sql'
export function createFirebaseSqlite({ migrate = true, fixture = true, beta = true } = {}) {
  const context = createIdentitySqlite({ fixture })
  if (fixture) context.sqlite.exec(readFileSync('tests/fixtures/google-identity.sql', 'utf8'))
  const applyFirebase = (sql = readFileSync(`cloudflare/worker/migrations/${firebaseMigration}`, 'utf8')) => context.apply(sql)
  if (migrate) {
    applyFirebase()
    context.apply(readFileSync('cloudflare/worker/migrations/0015_extend_mobile_sessions.sql', 'utf8'))
    if (beta) context.apply(readFileSync('cloudflare/worker/migrations/0016_add_household_beta.sql', 'utf8'))
  }
  return { ...context, applyFirebase }
}
