'use server'

import { cookies, headers } from 'next/headers'
import { firebaseAuthConfig, matchesFirebaseOrigin } from '@/lib/auth/firebase-config'
import { FirebaseVerificationError, verifyFirebaseToken } from '@/lib/auth/firebase-token'
import { canExchangeFirebaseSession } from '@/lib/auth/firebase-session-policy'
import { completeFirebaseLogin, getFirebaseAccount, revokeFirebaseSessions } from '@/lib/api/firebase-auth'
import { setFirebaseSessionCookie } from '@/lib/webauthn/session'
import { isFirebaseMockEnabled } from '@/lib/mock-mode'
import { allowFirebaseExchange } from '@/lib/api/firebase-rate-limit'

export type FirebaseExchangeResult = { ok: true; destination: '/' | '/onboarding' | '/auth/migration' | '/login?firebase=recovered' | '/login?firebase=suspended' } | { ok: false; reason: 'reauthenticate' | 'retry'; error: string }
const failure = { ok: false as const, reason: 'reauthenticate' as const, error: 'ログインを確認できませんでした。もう一度ログインしてください。' }

export async function exchangeFirebaseSession(token: string, mode: 'login' | 'refresh'): Promise<FirebaseExchangeResult> {
  const requestId = crypto.randomUUID()
  let stage = 'configuration'
  try {
    const config = firebaseAuthConfig()
    const requestHeaders = await headers()
    if (!config || !matchesFirebaseOrigin(requestHeaders, config) ||
      typeof token !== 'string' || token.length > 16 * 1024 || (mode !== 'login' && mode !== 'refresh')) return failure
    stage = 'rate-limit'
    if (!await allowFirebaseExchange(requestHeaders)) return { ok: false, reason: 'retry', error: 'ログインの試行回数が上限に達しました。しばらくしてからお試しください。' }
    stage = 'verification'
    const identity = isFirebaseMockEnabled()
      ? (await import('@/mocks/firebase-auth')).verifyMockFirebaseToken(token)
      : await verifyFirebaseToken(token, config.client)
    if ((identity.provider === 'google.com' && !config.client.googleEnabled) ||
      (identity.provider === 'apple.com' && !config.client.appleEnabled)) return failure
    stage = 'current-session'
    const cookieStore = await cookies()
    const currentToken = cookieStore.get('household_session')?.value
    const current = currentToken ? await getFirebaseAccount(currentToken) : null
    if (!canExchangeFirebaseSession(identity, current, mode, Math.floor(Date.now() / 1000))) return failure
    stage = 'database'
    const result = await completeFirebaseLogin(identity, { mode, currentToken })
    stage = 'cookie'
    if (result.kind === 'authenticated') {
      await setFirebaseSessionCookie(result.session)
      console.info('[authentication]', {requestId, householdId:result.session.householdId, outcome:'success', operation:'firebase_exchange'})
      cookieStore.delete('firebase_migration_request')
      cookieStore.delete('household_enrollment')
      return { ok: true, destination: '/' }
    }
    if (result.kind === 'enrollment_required') {
      const maxAge = Math.floor((Date.parse(result.expiresAt) - Date.now()) / 1000)
      if (!Number.isFinite(maxAge) || maxAge <= 0) return failure
      cookieStore.delete('household_session')
      cookieStore.delete('firebase_migration_request')
      cookieStore.set('household_enrollment', JSON.stringify({ id: result.ticketId, secret: result.browserSecret }), {
        httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/', maxAge: Math.min(maxAge, 600),
      })
      return { ok: true, destination: '/onboarding' }
    }
    if (result.kind === 'migration_pending') {
      const maxAge = Math.floor((Date.parse(result.expiresAt) - Date.now()) / 1000)
      if (!Number.isFinite(maxAge) || maxAge <= 0) return failure
      cookieStore.set('firebase_migration_request', JSON.stringify({ id: result.requestId, secret: result.browserSecret, code: result.code }), {
        httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: Math.min(maxAge, 1800),
      })
      return { ok: true, destination: '/auth/migration' }
    }
    cookieStore.delete('household_session')
    cookieStore.delete('firebase_migration_request')
    cookieStore.delete('household_enrollment')
    return { ok: true, destination: result.kind === 'household_suspended' ? '/login?firebase=suspended' : '/login?firebase=recovered' }
  } catch (error) {
    // 外部エラー本文・URL・token・メールは記録しない。段階は内部の固定値だけ。
    console.error('Firebaseセッション交換失敗', { requestId, stage, ...(error instanceof FirebaseVerificationError ? { verificationStage: error.stage } : {}) })
    // 通信障害やDB障害は認証の失効と区別する。Cookieは新規発行せず、既存期限の範囲だけ有効。
    return { ok: false, reason: 'retry', error: '認証を確認できませんでした。時間をおいてもう一度お試しください。' }
  }
}

export async function logoutAllFirebaseSessions(): Promise<{ ok: boolean; error?: string }> {
  try {
    const config = firebaseAuthConfig()
    if (!config || !matchesFirebaseOrigin(await headers(), config)) return failure
    const cookieStore = await cookies()
    const token = cookieStore.get('household_session')?.value
    if (!token) return failure
    await revokeFirebaseSessions(token)
    cookieStore.delete('household_session')
    return { ok: true }
  } catch { return { ok: false, error: 'ログアウトできませんでした。時間をおいてもう一度お試しください。' } }
}
