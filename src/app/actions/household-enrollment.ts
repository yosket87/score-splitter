'use server'
import { cookies, headers } from 'next/headers'
import { z } from 'zod'
import { betaEnrollmentConfig } from '@/lib/auth/beta-config'
import { firebaseAuthConfig, matchesFirebaseOrigin } from '@/lib/auth/firebase-config'
import { enrollmentCookieName, parseEnrollmentCookie } from '@/lib/auth/household-enrollment-cookie'
import { completeEnrollment } from '@/lib/api/household-enrollment'
import { setFirebaseSessionCookie } from '@/lib/webauthn/session'

export type EnrollmentState = { error?: string; destination?: '/' | '/login?enrollment=completed' }
const schema = z.object({ displayName: z.string().trim().min(1).max(60).refine(value => !/[\u0000-\u001f\u007f]/.test(value)), defaultPerson: z.enum(['husband', 'wife']), termsAccepted: z.literal('on') })
export async function enrollHousehold(_previous: EnrollmentState, form: FormData): Promise<EnrollmentState> {
  const beta = betaEnrollmentConfig()
  const firebase = firebaseAuthConfig()
  if (!beta) return { error: '現在、新しい家計の受付を停止しています。時間をおいてお試しください。' }
  if (!firebase || !matchesFirebaseOrigin(await headers(), firebase)) return { error: 'ログイン用のURLからやり直してください。' }
  const parsed = schema.safeParse({ displayName: form.get('displayName'), defaultPerson: form.get('defaultPerson'), termsAccepted: form.get('termsAccepted') })
  if (!parsed.success) return { error: '表示名（60文字以内）・家計担当・利用条件への同意を確認してください。' }
  const cookieStore = await cookies()
  const ticket = parseEnrollmentCookie(cookieStore.get(enrollmentCookieName)?.value)
  if (!ticket) return { error: '参加手続きの期限が切れました。もう一度Googleでログインしてください。' }
  try {
    const result = await completeEnrollment({ ticketId: ticket.id, browserSecret: ticket.secret, displayName: parsed.data.displayName, defaultPerson: parsed.data.defaultPerson, termsVersion: beta.termsVersion })
    if (result.kind === 'authenticated') await setFirebaseSessionCookie(result.session)
    cookieStore.delete(enrollmentCookieName)
    return { destination: result.kind === 'authenticated' ? '/' : '/login?enrollment=completed' }
  } catch {
    return { error: '家計を作成できませんでした。許可の期限・取消を確認し、同じGoogleアカウントでログインし直してください。通信障害の場合は時間をおいてお試しください。' }
  }
}
