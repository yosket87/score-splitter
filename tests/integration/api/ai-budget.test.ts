import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHouseholdDataSqlite, householdA, householdB } from '../../helpers/household-data-sqlite'
import { acquireDiagnosisLease } from '../../../cloudflare/worker/src/ai-diagnosis-store'
import { reserveAiBudget, settleAiBudget } from '../../../cloudflare/worker/src/ai-budget'

const runtime = { now: () => new Date('2026-10-02T12:00:00Z'), randomUUID: () => crypto.randomUUID() }
describe('外部AI通信の費用予約', () => {
  let fixture: ReturnType<typeof createHouseholdDataSqlite>
  beforeEach(() => {
    fixture = createHouseholdDataSqlite()
    fixture.sqlite.exec(`UPDATE ai_execution_guard SET run_token='run',run_expires_at='2026-10-02T13:00:00.000Z';
      UPDATE ai_budget_control SET enabled=1,daily_limit_nano_usd=10000;
      INSERT INTO ai_model_prices VALUES ('test-model',1,2);`)
  })
  afterEach(() => fixture.sqlite.close())
  const reserve = (context = householdA, model = 'test-model') => reserveAiBudget(fixture.db, runtime, context, 'run', {
    model, inputTokens: 1000, outputTokens: 2000, operation: 'classify',
  })
  it('複数世帯の同時予約を共有上限に収める', async () => {
    const results = await Promise.allSettled([reserve(), reserve(householdB), reserve()])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(2)
    expect(fixture.sqlite.prepare('SELECT SUM(reserved_nano_usd) total FROM ai_budget_reservations').get()?.total).toBe(10000)
  })
  it.each(['UPDATE ai_budget_control SET enabled=0', 'UPDATE ai_budget_control SET daily_limit_nano_usd=NULL',
    "UPDATE households SET status='suspended',access_epoch=access_epoch+1", "UPDATE ai_execution_guard SET run_token=NULL"])('設定または認可が無効なら拒否: %s', async sql => {
    fixture.sqlite.exec(sql)
    await expect(reserve()).rejects.toThrow()
  })
  it('未知単価を拒否する', async () => { await expect(reserve(householdA, 'unknown')).rejects.toThrow() })
  it('usage取得後だけ精算し、繰り返し精算で二重減算しない', async () => {
    const reservation = await reserve()
    await settleAiBudget(fixture.db, reservation, { input_tokens: 100, output_tokens: 200 })
    await settleAiBudget(fixture.db, reservation, { input_tokens: 1, output_tokens: 1 })
    expect(fixture.sqlite.prepare('SELECT reserved_nano_usd,actual_nano_usd FROM ai_budget_reservations').get()).toEqual({ reserved_nano_usd: 5000, actual_nano_usd: 500 })
  })
  it('usage欠落・不正は予約を残す', async () => {
    const reservation = await reserve()
    await settleAiBudget(fixture.db, reservation, undefined)
    await settleAiBudget(fixture.db, reservation, { input_tokens: -1, output_tokens: 20 })
    expect(fixture.sqlite.prepare('SELECT actual_nano_usd FROM ai_budget_reservations').get()?.actual_nano_usd).toBeNull()
  })
  it('停止→再開後も古い実行トークンで通信できない', async () => {
    fixture.sqlite.exec("UPDATE households SET status='suspended',access_epoch=access_epoch+1; UPDATE households SET status='active',access_epoch=access_epoch+1;")
    await expect(reserve()).rejects.toThrow()
  })
  it('日次上限0は日付が変わっても取得できない', async () => {
    fixture.sqlite.exec("UPDATE ai_execution_guard SET run_token=NULL,run_expires_at=NULL; INSERT INTO ai_household_limits VALUES ('3975b870-bbfa-49fd-ae3d-d273c9f6e107',0)")
    await expect(acquireDiagnosisLease(fixture.db,runtime,householdA,'202610','new-run')).resolves.toMatchObject({ acquired: false })
  })

  it('運営設定と監査記録を同時に確定し、不正設定では両方ロールバックする', () => {
    const insert = fixture.sqlite.prepare('INSERT INTO ai_budget_operations VALUES(?,?,?,?,?,?)')
    insert.run('op1','control','担当','停止演習',JSON.stringify({ enabled: 0, dailyLimitNanoUsd: 20000 }),'now')
    expect(fixture.sqlite.prepare('SELECT enabled FROM ai_budget_control').get()?.enabled).toBe(0)
    expect(() => insert.run('op2','control','担当','不正上限',JSON.stringify({ enabled: 1, dailyLimitNanoUsd: -1 }),'now')).toThrow()
    expect(fixture.sqlite.prepare('SELECT COUNT(*) n FROM ai_budget_operations').get()?.n).toBe(1)
    expect(fixture.sqlite.prepare('SELECT enabled FROM ai_budget_control').get()?.enabled).toBe(0)
  })
  it('未精算予約の請求確認後の手動精算を監査記録とともに保存する', async () => {
    const reservation = await reserve()
    fixture.sqlite.prepare('INSERT INTO ai_budget_operations VALUES(?,?,?,?,?,?)').run('op1','reconcile','担当','提供元の請求明細と照合済み',
      JSON.stringify({ reservationId: reservation, confirmedActualNanoUsd: 50, providerBillingVerified: true }),'now')
    expect(fixture.sqlite.prepare('SELECT actual_nano_usd FROM ai_budget_reservations').get()?.actual_nano_usd).toBe(50)
  })

})
