import Link from 'next/link'
import { cookies, headers } from 'next/headers'
import { BrandLogo } from '@/components/brand/brand-logo'
import { betaEnrollmentConfig } from '@/lib/auth/beta-config'
import { firebaseAuthConfig } from '@/lib/auth/firebase-config'
import { enrollmentCookieName, parseEnrollmentCookie } from '@/lib/auth/household-enrollment-cookie'
import { getEnrollmentDisplay } from '@/lib/api/household-enrollment'
import { EnrollmentForm } from '@/features/household-onboarding/enrollment-form'
export const dynamic = 'force-dynamic'
export default async function OnboardingPage() {
  const firebase = firebaseAuthConfig()
  const validHost = firebase && (await headers()).get('host') === new URL(firebase.origin).host
  const beta = betaEnrollmentConfig()
  const cookie = parseEnrollmentCookie((await cookies()).get(enrollmentCookieName)?.value)
  const ticket = validHost && beta && cookie ? await getEnrollmentDisplay(cookie.id, cookie.secret).catch(() => null) : null
  return <div className="app-shell min-h-screen px-5 py-8"><main id="main" className="app-solid-panel mx-auto w-full max-w-lg space-y-6 rounded-3xl p-5 sm:p-8">
    <BrandLogo />
    <h1 className="text-2xl font-bold leading-snug">{!beta ? '新しい家計の受付を停止しています' : ticket ? 'あなたの家計をはじめる' : 'もう一度ログインしてください'}</h1>
    {ticket ? <><p className="text-sm leading-relaxed text-sub-text">招待された方だけが利用できる限定βです。あなた専用の空の家計を作成します。パートナーの招待はまだ利用できません。</p><EnrollmentForm /></>
      : <><p className="text-sm leading-relaxed">{!beta ? '受付が再開するまでお待ちください。既存の家計には引き続きログインできます。' : '参加手続きの期限が切れたか、このブラウザでは確認できません。同じGoogleアカウントでログインし直してください。'}</p><Link href="/login" className="underline">ログイン画面へ</Link></>}
    <p className="text-sm"><Link href="/beta" className="underline">限定βのご案内・お問い合わせ</Link></p>
  </main></div>
}
