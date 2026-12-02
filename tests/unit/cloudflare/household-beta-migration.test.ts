import { describe,expect,it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createFirebaseSqlite } from '../../helpers/firebase-sqlite'
import { identitySnapshot } from '../../helpers/identity-sqlite'
const sql=readFileSync('cloudflare/worker/migrations/0016_add_household_beta.sql','utf8')
describe('限定βの互換migration',()=>{
 it('途中のDDL失敗で非空DBの全schema・保存値を戻せる',()=>{
  const {sqlite,apply}=createFirebaseSqlite({beta:false})
  try{
   const before=identitySnapshot(sqlite)
   const faulty=sql.replace('CREATE TABLE household_enrollment_tickets','SELECT * FROM missing_beta_fixture;\nCREATE TABLE household_enrollment_tickets')
   expect(()=>apply(faulty)).toThrow()
   expect(identitySnapshot(sqlite)).toEqual(before)
   apply(sql)
   for(const {table,rows} of before.rows){
    const columns=sqlite.prepare(`PRAGMA table_info("${table}")`).all().map(row=>String(row.name))
    const previousColumns=rows.length?Object.keys(rows[0]):columns
    const actual=sqlite.prepare(`SELECT ${previousColumns.map(column=>`"${column}"`).join(',')} FROM "${table}" ORDER BY rowid`).all()
    expect(actual).toEqual(rows)
   }
   expect(sqlite.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  }finally{sqlite.close()}
 })
 it('有効所属が重複する既存DBは値を削除せず移行拒否する',()=>{
  const {sqlite,apply}=createFirebaseSqlite({beta:false})
  try{
   sqlite.exec("INSERT INTO households(id,created_at) VALUES('extra','2026-09-06');INSERT INTO household_memberships(id,user_id,household_id,default_person,created_at) VALUES('duplicate','user-a','extra','husband','2026-09-06')")
   const before=identitySnapshot(sqlite)
   expect(()=>apply(sql)).toThrow()
   expect(identitySnapshot(sqlite)).toEqual(before)
  }finally{sqlite.close()}
 })
})
