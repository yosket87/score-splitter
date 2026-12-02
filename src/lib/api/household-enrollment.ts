import 'server-only'
import { completeEnrollment as complete, getEnrollmentDisplay as display } from '../../../cloudflare/worker/src/household-enrollment'
import { authOperation } from '../../../cloudflare/worker/src/google-auth-shared'
import { getDatabase, getRuntime } from './backend'
import { isFirebaseMockEnabled } from '@/lib/mock-mode'

export function getEnrollmentDisplay(id: string, secret: string) {
  return authOperation(async () => isFirebaseMockEnabled()
    ? (await import('@/mocks/household-enrollment')).getMockEnrollmentDisplay(id, secret)
    : display(getDatabase(), getRuntime(), id, secret))
}
export function completeEnrollment(input: { ticketId: string; browserSecret: string; displayName: string; defaultPerson: 'husband' | 'wife'; termsVersion: string }) {
  return authOperation(async () => isFirebaseMockEnabled()
    ? (await import('@/mocks/household-enrollment')).completeMockEnrollment(input)
    : complete(getDatabase(), getRuntime(), input))
}
