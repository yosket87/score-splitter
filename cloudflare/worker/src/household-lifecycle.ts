import { z } from 'zod'
import type { D1DatabaseLike, Runtime } from './d1'
import { authOperation } from './google-auth-shared'
import { HttpError } from './http'

const inputSchema = z.object({ householdId: z.string().trim().min(1).max(128), action: z.enum(['suspend','resume']), expectedEpoch: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), actor: z.string().trim().min(1).max(128), reason: z.string().trim().min(1).max(512) })

export function changeHouseholdStatus(db: D1DatabaseLike, runtime: Runtime, value: unknown) {
 return authOperation(async () => {
  const input = inputSchema.parse(value)
  // 監査行のtriggerで世帯更新・sessionとlease失効まで原子的に行う。
  const result = await db.prepare(`INSERT INTO household_admin_events(id,household_id,action,actor,reason,created_at)
   SELECT ?,id,?,?,?,? FROM households WHERE id=? AND access_epoch=?`)
   .bind(runtime.randomUUID(),input.action,input.actor,input.reason,runtime.now().toISOString(),input.householdId,input.expectedEpoch).run()
  if (!result.success || (result.meta?.changes ?? 0) < 1) throw new HttpError('世帯の状態が変わりました。確認し直してください。',409)
 })
}
