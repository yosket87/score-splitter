import { describe,expect,it } from 'vitest'
import { parseHouseholdArguments,operateHousehold } from '../../../scripts/household-admin.mjs'
describe('世帯運営CLI',()=>{
 it('環境・DB・非公開入力ファイルを必須にする',()=>{
  expect(()=>parseHouseholdArguments(['suspend'])).toThrow()
  expect(()=>parseHouseholdArguments(['suspend','--env','preview','--confirm-database','db','--input-file','input.json'])).toThrow()
  expect(parseHouseholdArguments(['suspend','--env','dev','--confirm-database','db','--input-file','input.json'])).toMatchObject({command:'suspend',environment:'dev',databaseId:'db'})
 })
 it('環境を変更する余計なcommandを受理しない',()=>{expect(()=>parseHouseholdArguments(['deploy'])).toThrow()})
 it('inspectに対象世帯を要求する',async()=>{await expect(operateHousehold({} as never,{} as never,{} as never,'inspect',{})).rejects.toThrow()})
})
