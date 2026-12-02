import { z } from 'zod'
import type { D1DatabaseLike, Runtime } from './d1'
import type { VerifiedFirebaseIdentity } from '../../../src/lib/auth/firebase-token'
import { authOperation, atomicAuth, hashSecret, randomSecret } from './google-auth-shared'
import { firebaseIdentitySchema, FirebaseAuthError } from './firebase-shared'
import { insertFirebaseSession, newFirebaseSession } from './firebase-session-sql'

const opaque = z.string().trim().min(1).max(512)
const secret = z.string().regex(/^[a-f0-9]{64}$/)
const approvalSchema = z.object({ requestId: opaque, code: secret, approvedBy: opaque, confirmationRef: opaque, expiresAt: z.iso.datetime() })
const inputSchema = z.object({ ticketId: opaque, browserSecret: secret, displayName: z.string().trim().min(1).max(60).regex(/^[^\u0000-\u001f\u007f]+$/), defaultPerson: z.enum(['husband', 'wife']), termsVersion: z.string().trim().min(1).max(100) })
interface EnrollmentRow {
 id: string; permit_id: string; project_id: string; uid: string; status: string; user_id: string; household_id: string;
 auth_time: number; issued_at: number; expires_at: string
}

export function approveEnrollment(db: D1DatabaseLike, runtime: Runtime, value: unknown) {
 return authOperation(async () => {
  const input = approvalSchema.parse(value), now = runtime.now().toISOString()
  if (Date.parse(input.expiresAt) <= Date.parse(now) || Date.parse(input.expiresAt) > Date.parse(now) + 7 * 86400000) throw new FirebaseAuthError()
  // 運営入力のUIDで上書きせず、検証済みの申請から主体を確定する。
  const result = await db.prepare(`INSERT INTO household_enrollment_permits
   (id,project_id,uid,user_id,household_id,approved_by,confirmation_ref,created_at,expires_at)
   SELECT ?,r.project_id,r.uid,?,?,?,?,?,? FROM firebase_migration_requests r
   WHERE r.id=? AND r.code_hash=? AND r.status='pending' AND julianday(r.expires_at)>julianday(?)
   AND julianday(r.expires_at)>julianday('now')
   AND NOT EXISTS(SELECT 1 FROM firebase_identities WHERE project_id=r.project_id AND uid=r.uid)`)
   .bind(runtime.randomUUID(), runtime.randomUUID(), runtime.randomUUID(), input.approvedBy, input.confirmationRef, now, input.expiresAt, input.requestId, await hashSecret(input.code), now).run()
  if (!result.success || (result.meta?.changes ?? 0) < 1) throw new FirebaseAuthError()
 })
}

export function startEnrollment(db: D1DatabaseLike, runtime: Runtime, value: VerifiedFirebaseIdentity) {
 return authOperation(async () => {
  const identity = firebaseIdentitySchema.parse(value), now = runtime.now(), seconds = Math.floor(now.getTime()/1000)
  if (identity.provider !== 'google.com') return null
  if (identity.expiresAt <= seconds || identity.authTime > seconds || identity.issuedAt > seconds || identity.authTime > identity.issuedAt || seconds - identity.authTime > 300) throw new FirebaseAuthError()
  const permit = await db.prepare(`SELECT id FROM household_enrollment_permits WHERE project_id=? AND uid=? AND status='approved'
   AND julianday(expires_at)>julianday(?) AND julianday(expires_at)>julianday('now')`).bind(identity.projectId, identity.uid, now.toISOString()).first<{id:string}>()
  if (!permit) return null
  const ticketId = runtime.randomUUID(), browserSecret = randomSecret()
  const expiresAt = new Date(Math.min(now.getTime()+600000, identity.expiresAt*1000)).toISOString()
  await db.prepare(`INSERT INTO household_enrollment_tickets(id,permit_id,secret_hash,auth_time,issued_at,created_at,expires_at) VALUES(?,?,?,?,?,?,?)`)
   .bind(ticketId, permit.id, await hashSecret(browserSecret), identity.authTime, identity.issuedAt, now.toISOString(), expiresAt).run()
  return { kind: 'enrollment_required' as const, ticketId, browserSecret, expiresAt }
 })
}

async function readTicket(db: D1DatabaseLike, runtime: Runtime, id: string, browserSecret: string) {
 if (!opaque.safeParse(id).success || !secret.safeParse(browserSecret).success) return null
 return db.prepare(`SELECT t.id,t.permit_id,t.auth_time,t.issued_at,t.expires_at,p.project_id,p.uid,p.status,p.user_id,p.household_id
  FROM household_enrollment_tickets t JOIN household_enrollment_permits p ON p.id=t.permit_id
  WHERE t.id=? AND t.secret_hash=? AND p.status IN ('approved','consumed')
  AND julianday(t.expires_at)>julianday(?) AND julianday(p.expires_at)>julianday(?)
  AND julianday(t.expires_at)>julianday('now') AND julianday(p.expires_at)>julianday('now')`)
  .bind(id, await hashSecret(browserSecret), runtime.now().toISOString(), runtime.now().toISOString()).first<EnrollmentRow>()
}
export function getEnrollmentDisplay(db: D1DatabaseLike, runtime: Runtime, id: string, browserSecret: string) {
 return authOperation(async () => {
  const row = await readTicket(db, runtime, id, browserSecret)
  return row ? { expiresAt: row.expires_at } : null
 })
}

export function completeEnrollment(db: D1DatabaseLike, runtime: Runtime, value: unknown) {
 return authOperation(async () => {
  const input = inputSchema.parse(value), row = await readTicket(db, runtime, input.ticketId, input.browserSecret)
  if (!row) throw new FirebaseAuthError()
  // 再送に対して新しい権限を発行しない。通常の本人再ログインで結果へ復帰する。
  if (row.status === 'consumed') return { kind: 'completed' as const, householdId: row.household_id }
  const now = runtime.now().toISOString(), claim = runtime.randomUUID(), memberId = runtime.randomUUID()
  const session = newFirebaseSession(now, row.user_id, memberId, row.household_id, input.defaultPerson, 0)
  const proof = `SELECT 1 FROM household_enrollment_permits WHERE id=? AND status='consuming' AND claim_id=?`
  const operations = [db.prepare(`UPDATE household_enrollment_permits SET status='consuming',claim_id=?
   WHERE id=? AND status='approved' AND julianday(expires_at)>julianday(?) AND julianday(expires_at)>julianday('now')
   AND NOT EXISTS(SELECT 1 FROM firebase_identities WHERE project_id=? AND uid=?)
   AND EXISTS(SELECT 1 FROM household_enrollment_tickets WHERE id=? AND secret_hash=?
    AND julianday(expires_at)>julianday(?) AND julianday(expires_at)>julianday('now'))`)
   .bind(claim, row.permit_id, now, row.project_id, row.uid, row.id, await hashSecret(input.browserSecret), now)]
  operations.push(db.prepare(`INSERT INTO households(id,created_at,beta_single_member) VALUES((SELECT ? WHERE EXISTS(${proof})),?,1)`)
   .bind(row.household_id, row.permit_id, claim, now))
  operations.push(db.prepare('INSERT INTO users(id,display_name,created_at,updated_at) VALUES(?,?,?,?)').bind(row.user_id, input.displayName, now, now))
  operations.push(db.prepare(`INSERT INTO household_memberships(id,user_id,household_id,default_person,role,created_at) VALUES(?,?,?,?,'admin',?)`)
   .bind(memberId, row.user_id, row.household_id, input.defaultPerson, now))
  operations.push(db.prepare('INSERT INTO firebase_identities(id,user_id,project_id,uid,email,created_at) VALUES(?,?,?,?,NULL,?)')
   .bind(runtime.randomUUID(), row.user_id, row.project_id, row.uid, now))
  operations.push(db.prepare(`INSERT INTO ai_execution_guard(id,household_id,run_token,run_expires_at,last_started_at,usage_date,daily_count,updated_at) VALUES(1,?,NULL,NULL,NULL,'1970-01-01',0,?)`).bind(row.household_id, now))
  operations.push(db.prepare('INSERT INTO ai_diagnosis_source_revision(id,household_id,revision,updated_at) VALUES(1,?,0,?)').bind(row.household_id, now))
  operations.push(db.prepare('INSERT INTO household_beta_consents(household_id,user_id,terms_version,accepted_at) VALUES(?,?,?,?)').bind(row.household_id, row.user_id, input.termsVersion, now))
  operations.push(db.prepare(`UPDATE household_enrollment_permits SET status='consumed',consumed_at=? WHERE id=? AND status='consuming' AND claim_id=?`).bind(now, row.permit_id, claim))
  operations.push(insertFirebaseSession(db, now, {projectId:row.project_id,uid:row.uid,provider:'google.com',email:null,authTime:row.auth_time,issuedAt:row.issued_at,expiresAt:Math.floor(Date.parse(row.expires_at)/1000)}, session, true))
  await atomicAuth(db, operations)
  return { kind: 'authenticated' as const, session }
 })
}

export function revokeEnrollment(db: D1DatabaseLike, runtime: Runtime, value: unknown) {
 return authOperation(async () => {
  const input = z.object({permitId:opaque,actor:opaque,reason:opaque}).parse(value)
  // 監査INSERTのtriggerを経由することで、取消と監査を単一statementに揃える。
  const result = await db.prepare(`INSERT INTO household_admin_events(id,action,actor,reason,created_at)
   SELECT ?,'enrollment_revoked',?,?,? FROM household_enrollment_permits WHERE id=? AND status='approved'`)
   .bind(`revoke:${input.permitId}`,input.actor,input.reason,runtime.now().toISOString(),input.permitId).run()
  if (!result.success || (result.meta?.changes ?? 0)<1) throw new FirebaseAuthError()
 })
}
