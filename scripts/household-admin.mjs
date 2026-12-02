import { readFile, stat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import ts from 'typescript'
import { createHash } from 'node:crypto'
import { parseArguments, verifyDatabase, runWrangler, createWranglerDatabase, writeInspection } from './google-auth-admin.mjs'

const failure = () => new Error('操作できませんでした。対象環境・DB・入力・現在の状態を確認してください。')
export function parseHouseholdArguments(args) {
 const [command,...flags] = args
 if (!['inspect','inspect-enrollment','approve-enrollment','suspend','resume','revoke-enrollment'].includes(command)) throw failure()
 const options = parseArguments([command.startsWith('inspect')?'inspect':'approve-migration',...flags])
 return {...options,command}
}
export async function operateHousehold(db, api, runtime, command, input) {
 if(command==='inspect-enrollment'){
  if(!input||typeof input.code!=='string'||!/^[a-f0-9]{64}$/.test(input.code))throw failure()
  const requests=(await db.prepare('SELECT id AS requestId,status,created_at AS createdAt,expires_at AS expiresAt FROM firebase_migration_requests WHERE code_hash=?').bind(createHash('sha256').update(input.code).digest('hex')).all()).results
  if(requests.length!==1)throw failure()
  return {requests}
 }
 if (command==='approve-enrollment') return api.approveEnrollment(db,runtime,input)
 if (command==='suspend'||command==='resume') return api.changeHouseholdStatus(db,runtime,{...input,action:command})
 if (command==='revoke-enrollment') return api.revokeEnrollment(db,runtime,input)
 if (command!=='inspect' || !input || typeof input.householdId!=='string' || !input.householdId.trim()) throw failure()
 const household=await db.prepare('SELECT id,status,access_epoch AS accessEpoch,beta_single_member AS betaSingleMember FROM households WHERE id=?').bind(input.householdId).first()
 if(!household) throw failure()
 return {household}
}
export async function main(args) {
 const options=parseHouseholdArguments(args),permissions=await stat(options.inputFile)
 if(!permissions.isFile()||(permissions.mode&0o077)!==0)throw failure()
 const input=JSON.parse(await readFile(options.inputFile,'utf8')),configFile=resolve('wrangler.jsonc')
 const parsed=ts.parseConfigFileTextToJson(configFile,await readFile(configFile,'utf8'))
 if(parsed.error)throw failure()
 const config=options.environment==='dev'?parsed.config.env?.dev:parsed.config
 const target=config?.d1_databases?.find(binding=>binding.binding==='DB')
 if(!target||target.database_id!==options.databaseId)throw failure()
 verifyDatabase(await runWrangler(['d1','list','--config',configFile,'--json']),target,options.databaseId)
 const directory=await mkdtemp(join(tmpdir(),'household-admin-'))
 try {
  const {build}=await import('esbuild')
  const db=createWranglerDatabase(target,options.environment,directory),output=join(directory,'domain.mjs')
  await build({stdin:{contents:"export * from './cloudflare/worker/src/household-enrollment.ts';export * from './cloudflare/worker/src/household-lifecycle.ts'",resolveDir:process.cwd(),loader:'ts'},bundle:true,platform:'node',format:'esm',outfile:output,logLevel:'silent'})
  const result=await operateHousehold(db,await import(pathToFileURL(output).href),{now:()=>new Date(),randomUUID:()=>crypto.randomUUID()},options.command,input)
  if(options.command.startsWith('inspect'))await writeInspection(options.outputFile,result)
  return `世帯運営操作が完了しました（${options.environment}）。`
 }finally{await rm(directory,{recursive:true,force:true})}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){main(process.argv.slice(2)).then(message=>process.stdout.write(`${message}\n`)).catch(()=>{process.stderr.write(`${failure().message}\n`);process.exitCode=1})}
