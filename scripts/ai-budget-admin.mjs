import { readFile, stat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import ts from 'typescript'
import { createWranglerDatabase, runWrangler, verifyDatabase, writeInspection } from './google-auth-admin.mjs'

const failure = () => new Error('AI予算の操作を拒否しました。環境・DB・入力・請求照合記録を確認してください。')
const integer = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= min && value <= max
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 1000

export function validateOperation(input) {
  if (!input || !text(input.actor) || !text(input.reason) || !input.payload || typeof input.payload !== 'object') throw failure()
  const p = input.payload
  switch (input.command) {
    case 'control':
      if (![0, 1].includes(p.enabled) || !integer(p.dailyLimitNanoUsd, 1)) throw failure()
      break
    case 'price':
      if (!text(p.model) || !integer(p.inputNanoUsdPerToken, 1, 1000000000) || !integer(p.outputNanoUsdPerToken, 1, 1000000000)) throw failure()
      break
    case 'household-limit':
      if (!text(p.householdId) || !integer(p.dailyLimit, 0, 10000)) throw failure()
      break
    case 'reconcile':
      if (!text(p.reservationId) || !integer(p.confirmedActualNanoUsd) || p.providerBillingVerified !== true) throw failure()
      break
    default: throw failure()
  }
  return input
}

export async function applyOperation(db, input) {
  const operation = validateOperation(input)
  const result = await db.prepare(`INSERT INTO ai_budget_operations(id,command,actor,reason,payload,created_at) VALUES(?,?,?,?,?,?)`)
    .bind(randomUUID(), operation.command, operation.actor, operation.reason, JSON.stringify(operation.payload), new Date().toISOString()).run()
  if (!result.success || (result.meta?.changes ?? 0) < 1) throw failure()
}

export function parseArguments(args) {
  const [command, ...flags] = args
  if (!['apply', 'inspect'].includes(command) || flags.length !== 6) throw failure()
  const values = new Map()
  for (let i = 0; i < flags.length; i += 2) {
    if (!['--env', '--confirm-database', command === 'apply' ? '--input-file' : '--output-file'].includes(flags[i]) || values.has(flags[i]) || !flags[i + 1]) throw failure()
    values.set(flags[i], flags[i + 1])
  }
  if (!['dev', 'production'].includes(values.get('--env')) || values.size !== 3) throw failure()
  return { command, environment: values.get('--env'), databaseId: values.get('--confirm-database'), path: values.get(command === 'apply' ? '--input-file' : '--output-file') }
}

export async function inspectBudget(db) {
  const control = await db.prepare('SELECT * FROM ai_budget_control').all()
  const prices = await db.prepare('SELECT * FROM ai_model_prices ORDER BY model').all()
  const householdLimits = await db.prepare('SELECT * FROM ai_household_limits ORDER BY household_id').all()
  const usage = await db.prepare(`SELECT usage_date,SUM(COALESCE(actual_nano_usd,reserved_nano_usd)) AS committed_nano_usd,
    SUM(CASE WHEN actual_nano_usd IS NULL THEN 1 ELSE 0 END) AS unknown_count FROM ai_budget_reservations GROUP BY usage_date ORDER BY usage_date DESC`).all()
  const unknown = await db.prepare(`SELECT id,household_id,operation,model,usage_date,reserved_nano_usd,created_at
    FROM ai_budget_reservations WHERE actual_nano_usd IS NULL ORDER BY created_at DESC`).all()
  return { control: control.results, prices: prices.results, householdLimits: householdLimits.results, usage: usage.results, unknown: unknown.results }
}

export async function main(args) {
  const options = parseArguments(args)
  let input
  if (options.command === 'apply') {
    const permissions = await stat(options.path)
    if (!permissions.isFile() || (permissions.mode & 0o077) !== 0) throw failure()
    input = validateOperation(JSON.parse(await readFile(options.path, 'utf8')))
  }
  const configFile = resolve('wrangler.jsonc')
  const parsed = ts.parseConfigFileTextToJson(configFile, await readFile(configFile, 'utf8'))
  if (parsed.error) throw failure()
  const config = options.environment === 'dev' ? parsed.config.env?.dev : parsed.config
  const target = config?.d1_databases?.find(binding => binding.binding === 'DB')
  if (!target || target.database_id !== options.databaseId) throw failure()
  // cf移行完了までは既存の環境・DB照合済みSQL境界を共有する。新たなCLI自動置換は行わない。
  verifyDatabase(await runWrangler(['d1', 'list', '--config', configFile, '--json']), target, options.databaseId)
  const directory = await mkdtemp(join(tmpdir(), 'ai-budget-admin-'))
  try {
    const db = createWranglerDatabase(target, options.environment, directory)
    if (options.command === 'inspect') await writeInspection(options.path, await inspectBudget(db))
    else await applyOperation(db, input)
    return `AI予算の${options.command === 'inspect' ? '確認情報保存' : '設定・監査記録'}が完了しました（${options.environment}）。`
  } finally { await rm(directory, { recursive: true, force: true }) }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(message => process.stdout.write(`${message}\n`)).catch(() => {
    process.stderr.write(`${failure().message}\n`)
    process.exitCode = 1
  })
}
