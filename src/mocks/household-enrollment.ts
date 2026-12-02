import { isFirebaseMockEnabled } from '@/lib/mock-mode'
import { getTable, insertRows, updateRows } from './db'
import { randomSecret, hashSecret } from '../../cloudflare/worker/src/google-auth-shared'
import { apiSession } from './auth-handlers'
import type { FirebaseSessionData } from '../../cloudflare/worker/src/firebase-session-sql'
function assertMock() { if (!isFirebaseMockEnabled()) throw new Error('ローカル検証専用です') }
export async function createMockEnrollment() {
  assertMock()
  const ticketId = crypto.randomUUID(), browserSecret = randomSecret(), expiresAt = new Date(Date.now() + 600_000).toISOString()
  insertRows('household_enrollment_tickets', [{ id: ticketId, browser_hash: await hashSecret(browserSecret), expires_at: expiresAt }])
  return { kind: 'enrollment_required' as const, ticketId, browserSecret, expiresAt }
}
export async function getMockEnrollmentDisplay(id: string, secret: string) {
  assertMock()
  const hash = await hashSecret(secret)
  const ticket = getTable('household_enrollment_tickets').find(row => row.id === id && row.browser_hash === hash && Date.parse(String(row.expires_at)) > Date.now())
  return ticket ? { expiresAt: String(ticket.expires_at) } : null
}
export async function completeMockEnrollment(input: { ticketId: string; browserSecret: string; displayName: string; defaultPerson: 'husband' | 'wife'; termsVersion: string }) {
  assertMock()
  if (!await getMockEnrollmentDisplay(input.ticketId, input.browserSecret)) throw new Error('参加期限が切れました')
  const ticket = getTable('household_enrollment_tickets').find(row => row.id === input.ticketId)!
  if (ticket.completed_household_id) return { kind: 'completed' as const, householdId: String(ticket.completed_household_id) }
  const householdId = crypto.randomUUID(), userId = crypto.randomUUID(), membershipId = crypto.randomUUID(), identityId = crypto.randomUUID()
  insertRows('households', [{ id: householdId, created_at: new Date().toISOString(), legacy_auth_key: null }])
  insertRows('ai_execution_guard', [{ household_id: householdId, id: 1, run_token: null, run_expires_at: null, last_started_at: null, usage_date: '1970-01-01', daily_count: 0, updated_at: new Date().toISOString() }])
  insertRows('ai_diagnosis_source_revision', [{ household_id: householdId, id: 1, revision: 0, updated_at: new Date().toISOString() }])
  insertRows('users', [{ id: userId, active: 1, display_name: input.displayName, session_epoch: 0, firebase_auth_time_floor: 0 }])
  insertRows('household_memberships', [{ id: membershipId, user_id: userId, household_id: householdId, default_person: input.defaultPerson, revoked_at: null }])
  insertRows('firebase_identities', [{ id: identityId, user_id: userId, project_id: 'yamawake-mock', uid: 'enrollment-a', email: null, revoked_at: null }])
  updateRows('household_enrollment_tickets', { id: `eq.${input.ticketId}` }, { completed_household_id: householdId })
  const row = insertRows('sessions', [{ token: randomSecret(), household_id: householdId, person: input.defaultPerson, auth_method: 'firebase', user_id: userId, membership_id: membershipId, session_epoch: 0, firebase_identity_id: identityId, firebase_auth_time: Math.floor(Date.now() / 1000), expires_at: new Date(Date.now() + 30 * 86400_000).toISOString() }])[0]
  return { kind: 'authenticated' as const, session: apiSession(row) as FirebaseSessionData }
}
