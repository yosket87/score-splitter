import { describe, expect, it } from 'vitest'
import { validateOperation } from '../../../scripts/ai-budget-admin.mjs'

describe('AI予算運営入力', () => {
  it('運営者・理由と明示された上限を必須とする', () => {
    expect(() => validateOperation({ command: 'control', actor: '担当', reason: '公開', payload: { enabled: 1, dailyLimitNanoUsd: 100000 } })).not.toThrow()
    expect(() => validateOperation({ command: 'control', actor: '', reason: '公開', payload: { enabled: 1 } })).toThrow()
    expect(() => validateOperation({ command: 'price', actor: '担当', reason: '確認', payload: { model: 'gpt-5-mini', inputNanoUsdPerToken: 0.25, outputNanoUsdPerToken: 2 } })).toThrow()
  })
  it('不明予約は請求照合の明示確認なしでは精算できない', () => {
    expect(() => validateOperation({ command: 'reconcile', actor: '担当', reason: '照合', payload: { reservationId: 'id', confirmedActualNanoUsd: 0 } })).toThrow()
    expect(() => validateOperation({ command: 'reconcile', actor: '担当', reason: '請求照合記録', payload: { reservationId: 'id', confirmedActualNanoUsd: 0, providerBillingVerified: true } })).not.toThrow()
  })
})
