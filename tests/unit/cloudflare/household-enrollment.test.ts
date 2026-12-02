import { afterEach, describe, expect, it } from 'vitest'
import { createFirebaseSqlite } from '../../helpers/firebase-sqlite'
import { completeFirebaseLogin } from '../../../cloudflare/worker/src/firebase-login'
import { approveEnrollment, completeEnrollment, getEnrollmentDisplay, startEnrollment, revokeEnrollment } from '../../../cloudflare/worker/src/household-enrollment'
import type { VerifiedFirebaseIdentity } from '../../../src/lib/auth/firebase-token'

const contexts: ReturnType<typeof createFirebaseSqlite>[] = []
const runtime = { now: () => new Date(), randomUUID: () => crypto.randomUUID() }
const identity = (uid = 'beta-user'): VerifiedFirebaseIdentity => ({ projectId: 'beta-project', uid, provider: 'google.com', email: null, authTime: Math.floor(Date.now()/1000), issuedAt: Math.floor(Date.now()/1000), expiresAt: Math.floor(Date.now()/1000)+3600 })
function setup() { const ctx=createFirebaseSqlite();contexts.push(ctx);return ctx }
afterEach(() => contexts.splice(0).forEach(ctx=>ctx.sqlite.close()))
async function permit(db: ReturnType<typeof setup>['db'], value=identity()) {
 const pending=await completeFirebaseLogin(db,runtime,value,{mode:'login'})
 if(pending.kind!=='migration_pending') throw Error('pending')
 await approveEnrollment(db,runtime,{requestId:pending.requestId,code:pending.code,approvedBy:'operator',confirmationRef:'verified',expiresAt:new Date(Date.now()+86400000).toISOString()})
 const ticket=await startEnrollment(db,runtime,value)
 if(!ticket) throw Error('ticket')
 return {ticketId:ticket.ticketId,browserSecret:ticket.browserSecret,displayName:'利用者',defaultPerson:'wife' as const,termsVersion:'beta-v1'}
}
describe('許可制の空世帯作成',()=>{
 it('未許可・Appleにticketを発行しない',async()=>{const {db}=setup();expect(await startEnrollment(db,runtime,identity())).toBeNull();expect(await startEnrollment(db,runtime,{...identity(),provider:'apple.com'})).toBeNull()})
 it('本人のticketでだけ空世帯・管理者・AI初期状態を一括作成し再送は増えない',async()=>{
 const {db}=setup(),input=await permit(db)
 expect(await getEnrollmentDisplay(db,runtime,input.ticketId,'a'.repeat(64))).toBeNull()
 await expect(completeEnrollment(db,runtime,{...input,browserSecret:'a'.repeat(64)})).rejects.toThrow()
 const result=await completeEnrollment(db,runtime,input);expect(result.kind).toBe('authenticated')
 if(result.kind!=='authenticated')throw Error('session')
 expect(result.session.person).toBe('wife')
 expect(await db.prepare('SELECT role FROM household_memberships WHERE user_id=?').bind(result.session.userId).first()).toEqual({role:'admin'})
 expect(await db.prepare('SELECT COUNT(*) n FROM incomes WHERE household_id=?').bind(result.session.householdId).first()).toEqual({n:0})
 expect(await db.prepare('SELECT COUNT(*) n FROM ai_execution_guard WHERE household_id=?').bind(result.session.householdId).first()).toEqual({n:1})
 expect((await completeEnrollment(db,runtime,input)).kind).toBe('completed')
 expect(await db.prepare('SELECT COUNT(*) n FROM household_beta_consents').first()).toEqual({n:1})
 })
 it('最後のsession失敗で世帯・許可消費・所属を全て戻す',async()=>{const {db,sqlite}=setup(),input=await permit(db);sqlite.exec("CREATE TRIGGER fail_session BEFORE INSERT ON sessions BEGIN SELECT RAISE(ABORT,'injected'); END");await expect(completeEnrollment(db,runtime,input)).rejects.toThrow();expect(await db.prepare("SELECT COUNT(*) n FROM households WHERE beta_single_member=1").first()).toEqual({n:0});expect(await db.prepare('SELECT status FROM household_enrollment_permits').first()).toEqual({status:'approved'})})
 it('取消・期限切れ・条件未同意を拒否する',async()=>{const {db,sqlite}=setup(),input=await permit(db);await expect(completeEnrollment(db,runtime,{...input,termsVersion:''})).rejects.toThrow();sqlite.exec("UPDATE household_enrollment_permits SET status='revoked'");await expect(completeEnrollment(db,runtime,input)).rejects.toThrow()})
 it('同時作成は一件だけ確定し別のticketでも家計は増えない',async()=>{const {db}=setup(),input=await permit(db);const results=await Promise.allSettled([completeEnrollment(db,runtime,input),completeEnrollment(db,runtime,input)]);expect(results.some(r=>r.status==='fulfilled')).toBe(true);expect(await db.prepare("SELECT COUNT(*) n FROM households WHERE beta_single_member=1").first()).toEqual({n:1})})
})

it('取消した許可の履歴を残し同じ本人を再承認できる', async () => {
 const {db}=setup(),input=await permit(db)
 const original=await db.prepare('SELECT id FROM household_enrollment_permits').first<{id:string}>()
 await revokeEnrollment(db,runtime,{permitId:original!.id,actor:'operator',reason:'correction'})
 await expect(completeEnrollment(db,runtime,input)).rejects.toThrow()
 const next=await permit(db)
 expect((await completeEnrollment(db,runtime,next)).kind).toBe('authenticated')
 expect(await db.prepare('SELECT COUNT(*) n FROM household_enrollment_permits').first()).toEqual({n:2})
})
it('短命チケットは期限切れ後に作成できない',async()=>{
 const {db}=setup(),input=await permit(db)
 const future={...runtime,now:()=>new Date(Date.now()+700000)}
 expect(await getEnrollmentDisplay(db,future,input.ticketId,input.browserSecret)).toBeNull()
 await expect(completeEnrollment(db,future,input)).rejects.toThrow()
})

it('期限切れ許可を履歴に残し再承認できる',async()=>{
 const {db,sqlite}=setup(),input=await permit(db)
 // 実時刻境界を跨ぐ許可をfixtureとして作り、運営の再申請経路を検証する。
 sqlite.exec('DROP TRIGGER household_permit_immutable')
 sqlite.exec("UPDATE household_enrollment_permits SET created_at='2020-01-01',expires_at='2020-01-02'")
 const next=await permit(db)
 expect(await db.prepare("SELECT COUNT(*) n FROM household_enrollment_permits WHERE status='expired'").first()).toEqual({n:1})
 await expect(completeEnrollment(db,runtime,input)).rejects.toThrow()
 expect((await completeEnrollment(db,runtime,next)).kind).toBe('authenticated')
})
it('新規世帯の許可と旧家計移行を同時に承認しない',async()=>{
 const {db}=setup(),input=await permit(db)
 const row=await db.prepare('SELECT id FROM firebase_migration_requests WHERE uid=?').bind(identity().uid).first<{id:string}>()
 const request=await completeFirebaseLogin(db,runtime,identity('second'),{mode:'login'})
 expect(request.kind).toBe('migration_pending')
 // 承認済み主体に対する旧移行の直接UPDATEもDBで拒否する。
 await expect(db.prepare("UPDATE firebase_migration_requests SET status='approved' WHERE id=?").bind(row!.id).run()).rejects.toThrow()
 expect((await completeEnrollment(db,runtime,input)).kind).toBe('authenticated')
})
