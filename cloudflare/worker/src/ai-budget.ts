import type { D1DatabaseLike, Runtime } from './d1'
import { assertHouseholdContext, type HouseholdContext } from './households'
import { HttpError } from './http'

export interface AiBudgetRequest {
  model: string
  inputTokens: number
  outputTokens: number
  operation: 'classify' | 'narrative'
}
export interface AiUsage { input_tokens: number; output_tokens: number }
export interface AiBudgetHooks {
  reserve(request: AiBudgetRequest): Promise<string>
  settle(reservationId: string, usage: AiUsage | undefined): Promise<void>
}

export async function reserveAiBudget(
  db: D1DatabaseLike, runtime: Runtime, context: HouseholdContext,
  runToken: string, request: AiBudgetRequest,
): Promise<string> {
  assertHouseholdContext(context)
  if (![request.inputTokens, request.outputTokens].every(value => Number.isSafeInteger(value) && value > 0 && value <= 200000)) {
    throw new HttpError('AI入力の上限を超えました', 400)
  }
  const id = runtime.randomUUID()
  const now = runtime.now().toISOString()
  // 共有残高・停止・リース・単価を同一INSERT内で判定する。予約の期限切れ解放は行わない。
  const result = await db.prepare(`INSERT INTO ai_budget_reservations
    (id,household_id,run_token,usage_date,operation,model,input_tokens_limit,output_tokens_limit,
     input_nano_usd_per_token,output_nano_usd_per_token,reserved_nano_usd,created_at)
    SELECT ?,?,?,?, ?,p.model,?,?,p.input_nano_usd_per_token,p.output_nano_usd_per_token,
      ? * p.input_nano_usd_per_token + ? * p.output_nano_usd_per_token,?
    FROM ai_model_prices p JOIN ai_budget_control c ON c.id=1
    WHERE p.model=? AND c.enabled=1 AND c.daily_limit_nano_usd IS NOT NULL
      AND (? * p.input_nano_usd_per_token + ? * p.output_nano_usd_per_token)
        <= c.daily_limit_nano_usd - COALESCE((SELECT SUM(COALESCE(actual_nano_usd,reserved_nano_usd))
          FROM ai_budget_reservations WHERE usage_date=?),0)
      AND EXISTS(SELECT 1 FROM households WHERE id=? AND status='active')
      AND EXISTS(SELECT 1 FROM ai_execution_guard WHERE household_id=? AND run_token=? AND run_expires_at>?)`)
    .bind(id,context.householdId,runToken,now.slice(0,10),request.operation,
      request.inputTokens,request.outputTokens,request.inputTokens,request.outputTokens,now,request.model,
      request.inputTokens,request.outputTokens,now.slice(0,10),context.householdId,context.householdId,runToken,now).run()
  if (!result.success || (result.meta?.changes ?? 0) !== 1) throw new HttpError('AIの利用を停止中か、利用予算の上限に達しました', 429)
  return id
}

export async function settleAiBudget(db: D1DatabaseLike, reservationId: string, usage: AiUsage | undefined): Promise<void> {
  // timeout・SDKのparse失敗・usage欠落では請求有無が不明なため、最大予約を維持する。
  if (!usage || ![usage.input_tokens,usage.output_tokens].every(value => Number.isSafeInteger(value) && value >= 0)) return
  const result = await db.prepare(`UPDATE ai_budget_reservations
    SET actual_nano_usd=? * input_nano_usd_per_token + ? * output_nano_usd_per_token
    WHERE id=? AND actual_nano_usd IS NULL AND input_tokens_limit>=? AND output_tokens_limit>=?`)
    .bind(usage.input_tokens,usage.output_tokens,reservationId,usage.input_tokens,usage.output_tokens).run()
  if (!result.success) throw new Error('AI利用量の精算に失敗しました')
}
