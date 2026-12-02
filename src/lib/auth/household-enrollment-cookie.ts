import { z } from 'zod'
export const enrollmentCookieName = 'household_enrollment'
const schema = z.object({ id: z.string().min(1).max(100), secret: z.string().regex(/^[0-9a-f]{64}$/) })
export function parseEnrollmentCookie(raw: string | undefined) {
  if (!raw || raw.length > 400) return null
  try { const value = schema.safeParse(JSON.parse(raw)); return value.success ? value.data : null } catch { return null }
}
