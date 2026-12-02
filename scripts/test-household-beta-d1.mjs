import assert from 'node:assert/strict'
import { readFile, readdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import { createMiniflare } from './miniflare-fixture.mjs'
import { assertD1RemoteTriggerSyntax } from './identity-migration-sql.mjs'

// 外部の設定・DBを読まず、隔離したworkerd/D1だけで検証する。
const directory=await mkdtemp(join(tmpdir(),'household-beta-d1-'))
const mf=createMiniflare({modules:true,script:'export default {fetch(){return new Response("fixture")}}',compatibilityDate:'2026-07-08',d1Databases:{DB:'beta-fixture'}})
try {
 const file=join(directory,'api.mjs')
 await build({stdin:{contents:"export * from './cloudflare/worker/src/household-enrollment.ts';export * from './cloudflare/worker/src/household-lifecycle.ts';export * from './cloudflare/worker/src/firebase-login.ts';export * from './cloudflare/worker/src/firebase-session.ts'",resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',outfile:file})
 const api=await import(pathToFileURL(file).href),db=await mf.getD1Database('DB')
 for(const name of (await readdir('cloudflare/worker/migrations')).filter(name=>name.endsWith('.sql')).sort()){
  const sql=await readFile(`cloudflare/worker/migrations/${name}`,'utf8')
  await db.exec(sql.replace(/--[^\n]*/g,'').replace(/\s+/g,' '))
 }
 assertD1RemoteTriggerSyntax((await db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='trigger'").all()).results)
 const runtime={now:()=>new Date(),randomUUID:()=>crypto.randomUUID()}
 const create=async uid=>{
  const seconds=Math.floor(Date.now()/1000),identity={projectId:'beta-project',uid,provider:'google.com',email:null,authTime:seconds,issuedAt:seconds,expiresAt:seconds+3600}
  const pending=await api.completeFirebaseLogin(db,runtime,identity,{mode:'login'});assert.equal(pending.kind,'migration_pending')
  await api.approveEnrollment(db,runtime,{requestId:pending.requestId,code:pending.code,approvedBy:'operator',confirmationRef:'verified-fixture',expiresAt:new Date(Date.now()+86400000).toISOString()})
  const ticket=await api.completeFirebaseLogin(db,runtime,identity,{mode:'login'});assert.equal(ticket.kind,'enrollment_required')
  const input={ticketId:ticket.ticketId,browserSecret:ticket.browserSecret,displayName:'検証利用者',defaultPerson:'wife',termsVersion:'beta-v1'}
  const result=await api.completeEnrollment(db,runtime,input);assert.equal(result.kind,'authenticated')
  assert.equal((await api.completeEnrollment(db,runtime,input)).kind,'completed')
  return {session:result.session,identity}
 }
 const a=await create('user-a'),b=await create('user-b')
 assert.notEqual(a.session.householdId,b.session.householdId)
 await api.changeHouseholdStatus(db,runtime,{householdId:a.session.householdId,action:'suspend',expectedEpoch:0,actor:'operator',reason:'drill'})
 assert.equal(await api.readFirebaseSession(db,a.session.token,new Date()),null)
 assert.ok(await api.readFirebaseSession(db,b.session.token,new Date()))
 assert.equal((await api.completeFirebaseLogin(db,runtime,a.identity,{mode:'login'})).kind,'household_suspended')
 const row=await db.prepare("SELECT COUNT(*) n FROM households WHERE beta_single_member=1").first();assert.equal(row.n,2)
 await api.changeHouseholdStatus(db,runtime,{householdId:a.session.householdId,action:'resume',expectedEpoch:1,actor:'operator',reason:'drill-finished'})
 assert.equal(await api.readFirebaseSession(db,a.session.token,new Date()),null)
 assert.equal((await api.completeFirebaseLogin(db,runtime,a.identity,{mode:'login'})).kind,'authenticated')
 console.log('限定β: 実D1相当で2世帯作成・再送・停止/再開・セッション分離を確認')
}finally{await mf.dispose();await rm(directory,{recursive:true,force:true})}
