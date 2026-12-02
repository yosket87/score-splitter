import { afterEach, describe, expect, it } from 'vitest'
import { createFirebaseSqlite } from '../../helpers/firebase-sqlite'
import { legacyHouseholdId } from '../../helpers/identity-sqlite'

const contexts: ReturnType<typeof createFirebaseSqlite>[] = []
function setup() {
  const context = createFirebaseSqlite()
  contexts.push(context)
  return context
}
afterEach(() => contexts.splice(0).forEach(context => context.sqlite.close()))
describe('限定βの世帯境界', () => {
  it('既存家計の値を維持し、停止した世帯の直接書込をDBで拒否する', () => {
    const { sqlite } = setup()
    const before = sqlite.prepare('SELECT * FROM incomes').all()
    sqlite.prepare("UPDATE households SET status='suspended',access_epoch=access_epoch+1 WHERE id=?").run(legacyHouseholdId)
    expect(sqlite.prepare('SELECT * FROM incomes').all()).toEqual(before)
    expect(() => sqlite.prepare('UPDATE incomes SET amount=amount+1 WHERE household_id=?').run(legacyHouseholdId)).toThrow()
    expect(() => sqlite.prepare('DELETE FROM incomes WHERE household_id=?').run(legacyHouseholdId)).toThrow()
    expect(sqlite.prepare('SELECT * FROM incomes').all()).toEqual(before)
  })
  it('停止時にセッションとAIリースを失効し再開しても復活しない', () => {
    const { sqlite } = setup()
    sqlite.prepare("UPDATE ai_execution_guard SET run_token='run',run_expires_at='2099-01-01' WHERE household_id=?").run(legacyHouseholdId)
    sqlite.prepare("UPDATE households SET status='suspended',access_epoch=access_epoch+1 WHERE id=?").run(legacyHouseholdId)
    expect(sqlite.prepare('SELECT COUNT(*) n FROM sessions').get()).toEqual({ n: 0 })
    expect(sqlite.prepare('SELECT run_token FROM ai_execution_guard WHERE household_id=?').get(legacyHouseholdId)).toEqual({ run_token: null })
    sqlite.prepare("UPDATE households SET status='active',access_epoch=access_epoch+1 WHERE id=?").run(legacyHouseholdId)
    expect(sqlite.prepare('SELECT run_token FROM ai_execution_guard WHERE household_id=?').get(legacyHouseholdId)).toEqual({ run_token: null })
  })
})

it('運営の停止・再開は監査と同時に確定し古い世代を拒否する', async () => {
 const { changeHouseholdStatus } = await import('../../../cloudflare/worker/src/household-lifecycle')
 const { sqlite, db } = setup(), runtime={now:()=>new Date(),randomUUID:()=>crypto.randomUUID()}
 const input={householdId:legacyHouseholdId,action:'suspend',expectedEpoch:0,actor:'operator',reason:'support'}
 await changeHouseholdStatus(db,runtime,input)
 expect(sqlite.prepare('SELECT status,access_epoch FROM households WHERE id=?').get(legacyHouseholdId)).toEqual({status:'suspended',access_epoch:1})
 await expect(changeHouseholdStatus(db,runtime,{...input,action:'resume'})).rejects.toThrow()
 expect(sqlite.prepare('SELECT COUNT(*) n FROM household_admin_events').get()).toEqual({n:1})
 await changeHouseholdStatus(db,runtime,{...input,action:'resume',expectedEpoch:1})
 expect(sqlite.prepare('SELECT status,access_epoch FROM households WHERE id=?').get(legacyHouseholdId)).toEqual({status:'active',access_epoch:2})
})

it('停止と再開を跨いだログインの遅延INSERTを拒否する',async()=>{
 const context=createFirebaseSqlite({fixture:false});contexts.push(context);const {db,sqlite}=context
 const {insertFirebaseSession,newFirebaseSession}=await import('../../../cloudflare/worker/src/firebase-session-sql')
 const {completeFirebaseLogin}=await import('../../../cloudflare/worker/src/firebase-login')
 const {approveFirebaseMigration}=await import('../../../cloudflare/worker/src/firebase-migrations')
 const runtime={now:()=>new Date(),randomUUID:()=>crypto.randomUUID()},seconds=Math.floor(Date.now()/1000)
 const identity={projectId:'beta-project',uid:'existing',provider:'google.com' as const,email:null,authTime:seconds,issuedAt:seconds,expiresAt:seconds+3600}
 sqlite.prepare("UPDATE households SET status='suspended',access_epoch=access_epoch+1 WHERE id=?").run(legacyHouseholdId)
 sqlite.prepare("UPDATE households SET status='active',access_epoch=access_epoch+1 WHERE id=?").run(legacyHouseholdId)
 const pending=await completeFirebaseLogin(db,runtime,identity,{mode:'login'});if(pending.kind!=='migration_pending')throw Error()
 await approveFirebaseMigration(db,runtime,{requestId:pending.requestId,code:pending.code,approvedBy:'operator',confirmationRef:'verified',householdId:legacyHouseholdId,defaultPerson:'husband',legacySlot:'existing-member-1'})
 const linked=await completeFirebaseLogin(db,runtime,identity,{mode:'login'});if(linked.kind!=='authenticated')throw Error()
 const old=newFirebaseSession(new Date().toISOString(),linked.session.userId,linked.session.membershipId,legacyHouseholdId,'husband',0)
 sqlite.prepare("UPDATE households SET status='suspended',access_epoch=access_epoch+1 WHERE id=?").run(legacyHouseholdId)
 sqlite.prepare("UPDATE households SET status='active',access_epoch=access_epoch+1 WHERE id=?").run(legacyHouseholdId)
 await expect(db.batch([insertFirebaseSession(db,new Date().toISOString(),identity,old,false,null,2)])).rejects.toThrow()
 expect((await completeFirebaseLogin(db,runtime,identity,{mode:'login'})).kind).toBe('authenticated')
})
it('停止前の認証contextでは再開後のAIリースを取得できない', async()=>{
 const { createHouseholdDataSqlite,householdA }=await import('../../helpers/household-data-sqlite')
 const { acquireDiagnosisLease }=await import('../../../cloudflare/worker/src/ai-diagnosis-store')
 const {db,sqlite}=createHouseholdDataSqlite()
 try{
  sqlite.prepare("UPDATE households SET status='suspended',access_epoch=access_epoch+1 WHERE id=?").run(householdA.householdId)
  sqlite.prepare("UPDATE households SET status='active',access_epoch=access_epoch+1 WHERE id=?").run(householdA.householdId)
  const result=await acquireDiagnosisLease(db,{now:()=>new Date(),randomUUID:()=>crypto.randomUUID()},{...householdA,accessEpoch:0},'202611','a'.repeat(64))
  expect(result.acquired).toBe(false)
 }finally{sqlite.close()}
})
it('停止中の旧sessionを全方式で拒否し再開後の世代を返す',async()=>{
 const {db,sqlite}=setup(),{getSession}=await import('../../../cloudflare/worker/src/sessions')
 const now=new Date().toISOString(),token='c'.repeat(64)
 sqlite.prepare("INSERT INTO sessions(token,household_id,person,auth_method,expires_at,created_at) VALUES(?,?,'husband','password','2099-01-01',?)").run(token,legacyHouseholdId,now)
 expect(await getSession(db,token)).toMatchObject({accessEpoch:0})
 sqlite.prepare("UPDATE households SET status='suspended',access_epoch=access_epoch+1 WHERE id=?").run(legacyHouseholdId)
 expect(await getSession(db,token)).toBeNull()
})
