import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
const mocks = vi.hoisted(() => ({ cookies: { get: vi.fn(), delete: vi.fn() }, headers: vi.fn(), complete: vi.fn(), session: vi.fn() }))
vi.mock('next/headers', () => ({ cookies: async () => mocks.cookies, headers: mocks.headers }))
vi.mock('@/lib/auth/firebase-config', () => ({ firebaseAuthConfig: () => ({ origin: 'https://app.example.com' }), matchesFirebaseOrigin: (headers: Headers) => headers.get('origin') === 'https://app.example.com' && headers.get('host') === 'app.example.com' }))
vi.mock('@/lib/api/household-enrollment', () => ({ completeEnrollment: mocks.complete }))
vi.mock('@/lib/webauthn/session', () => ({ setFirebaseSessionCookie: mocks.session }))
import { enrollHousehold } from '@/app/actions/household-enrollment'
function form() { const data = new FormData(); data.set('displayName', '田中'); data.set('defaultPerson', 'wife'); data.set('termsAccepted', 'on'); return data }
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('BETA_ENROLLMENT_ENABLED', 'true'); vi.stubEnv('BETA_CONTACT_EMAIL', 'contact@example.com'); vi.stubEnv('BETA_TERMS_VERSION', 'v1'); vi.stubEnv('BETA_DATA_RETENTION_DAYS', '30')
  mocks.headers.mockResolvedValue(new Headers({ origin: 'https://app.example.com', host: 'app.example.com' }))
  mocks.cookies.get.mockReturnValue({ value: JSON.stringify({ id: 'ticket', secret: 'a'.repeat(64) }) })
  mocks.complete.mockResolvedValue({ kind: 'authenticated', session: { token: 'session' } })
})
afterEach(() => vi.unstubAllEnvs())
describe('限定β世帯作成Action', () => {
  it('DB確定後だけ通常セッションを発行しチケットを削除する', async () => {
    expect(await enrollHousehold({}, form())).toEqual({ destination: '/' })
    expect(mocks.complete).toHaveBeenCalledWith({ ticketId: 'ticket', browserSecret: 'a'.repeat(64), displayName: '田中', defaultPerson: 'wife', termsVersion: 'v1' })
    expect(mocks.complete.mock.invocationCallOrder[0]).toBeLessThan(mocks.session.mock.invocationCallOrder[0])
    expect(mocks.cookies.delete).toHaveBeenCalledWith('household_enrollment')
  })
  it.each(['BETA_ENROLLMENT_ENABLED', 'BETA_CONTACT_EMAIL', 'BETA_TERMS_VERSION', 'BETA_DATA_RETENTION_DAYS'])('設定%s不足なら作成しない', async key => {
    vi.stubEnv(key, ''); expect(await enrollHousehold({}, form())).toHaveProperty('error'); expect(mocks.complete).not.toHaveBeenCalled()
  })
  it.each([['BETA_CONTACT_EMAIL', 'not-an-email'], ['BETA_DATA_RETENTION_DAYS', '0'], ['BETA_DATA_RETENTION_DAYS', '-1'], ['BETA_DATA_RETENTION_DAYS', '1.5'], ['BETA_TERMS_VERSION', '  ']])('設定%sが不正なときも作成しない', async (key, value) => {
    vi.stubEnv(key, value); expect(await enrollHousehold({}, form())).toHaveProperty('error'); expect(mocks.complete).not.toHaveBeenCalled()
  })
  it('異origin・同意なし・長い表示名・不正担当・Cookieなしを拒否する', async () => {
    mocks.headers.mockResolvedValueOnce(new Headers({ origin: 'https://evil.example' }))
    expect(await enrollHousehold({}, form())).toHaveProperty('error')
    for (const [key, value] of [['termsAccepted', ''], ['displayName', '名'.repeat(61)], ['defaultPerson', 'other']]) { const data = form(); data.set(key, value); expect(await enrollHousehold({}, data)).toHaveProperty('error') }
    mocks.cookies.get.mockReturnValue(undefined); expect(await enrollHousehold({}, form())).toHaveProperty('error')
    expect(mocks.complete).not.toHaveBeenCalled()
  })
  it('作成済みは再ログインへ戻しsessionを再発行しない', async () => {
    mocks.complete.mockResolvedValue({ kind: 'completed', householdId: 'private' })
    expect(await enrollHousehold({}, form())).toEqual({ destination: '/login?enrollment=completed' }); expect(mocks.session).not.toHaveBeenCalled()
  })
  it('DB障害ではCookieを消さず内部情報を返さない', async () => {
    mocks.complete.mockRejectedValue(new Error('SECRET'))
    expect(JSON.stringify(await enrollHousehold({}, form()))).not.toContain('SECRET'); expect(mocks.session).not.toHaveBeenCalled(); expect(mocks.cookies.delete).not.toHaveBeenCalled()
  })
})
