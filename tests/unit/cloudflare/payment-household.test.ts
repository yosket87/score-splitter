import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHouseholdDataSqlite, householdA as a, householdB as b } from '../../helpers/household-data-sqlite'
import * as payment from '../../../cloudflare/worker/src/payment-status'
const runtime = { now: () => new Date('2026-09-05T00:00:00Z'), randomUUID: () => crypto.randomUUID() }
const actorA = { ...a, person: null, authMethod: 'password' as const }
const actorB = { ...b, person: null, authMethod: 'password' as const }
describe('振込の世帯境界（全migration実SQL）', () => {
  let fixture: ReturnType<typeof createHouseholdDataSqlite>
  beforeEach(() => { fixture = createHouseholdDataSqlite() })
  afterEach(() => fixture?.sqlite.close())
  function income(householdId: string, id: string) {
    fixture.sqlite.prepare("INSERT INTO incomes(id,household_id,month,label,amount,person,created_at,updated_at) VALUES(?,?,'202609','収入',100,'husband','now','now')").run(id, householdId)
  }
  it('同operation IDの再送とsnapshotを世帯ごとに分離する', async () => {
    income(a.householdId, 'a'); income(b.householdId, 'b')
    const operationId = crypto.randomUUID()
    const input = { month: '202609', operationId, expectedRevision: 1, confirmedSignedYen: 50, paidOn: '2026-09-05' }
    const ra = await payment.recordPayment(fixture.db, runtime, actorA, input)
    const rb = await payment.recordPayment(fixture.db, runtime, actorB, input)
    expect(ra.paymentId).not.toBe(rb.paymentId)
    expect(await payment.recordPayment(fixture.db, runtime, actorA, input)).toEqual(ra)
    const status = await payment.getPaymentStatus(fixture.db, a, '202609')
    expect(JSON.stringify(status)).not.toContain('"id":"b"')
    await expect(payment.correctPayment(fixture.db, runtime, actorB, { month: '202609', operationId: crypto.randomUUID(), expectedRevision: 2, paymentId: ra.paymentId, reason: '取消', replacement: null })).rejects.toMatchObject({ status: 404 })
  })
  it('runtime context欠落は振込store経路でDB操作前に拒否する', async () => {
    const missing = undefined as never
    await expect(payment.getPaymentStatus(fixture.db, missing, '202609')).rejects.toMatchObject({ status: 401 })
    await expect(payment.recordPayment(fixture.db, runtime, missing, {})).rejects.toMatchObject({ status: 401 })
  })
  it('振込batchの後段失敗はoperation/payment/revisionをrollbackする', async () => {
    income(a.householdId, 'ia'); income(b.householdId, 'ib')
    const input = { month: '202609', operationId: crypto.randomUUID(), expectedRevision: 1, confirmedSignedYen: 50, paidOn: '2026-09-05' }
    const first = await payment.recordPayment(fixture.db, runtime, actorB, input)
    const beforeA = await payment.getPaymentStatus(fixture.db, a, '202609')
    const beforeB = await payment.getPaymentStatus(fixture.db, b, '202609')
    await expect(payment.recordPayment(fixture.db, { ...runtime, randomUUID: () => first.paymentId! }, actorA, input)).rejects.toMatchObject({ status: 500 })
    expect(await payment.getPaymentOperation(fixture.db, a, '202609', input.operationId)).toBeNull()
    expect(await payment.getPaymentStatus(fixture.db, a, '202609')).toEqual(beforeA)
    expect(await payment.getPaymentStatus(fixture.db, b, '202609')).toEqual(beforeB)
  })
})
