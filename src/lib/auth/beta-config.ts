import 'server-only'
import { z } from 'zod'

export function betaEnrollmentConfig() {
  const email = z.email().safeParse(process.env.BETA_CONTACT_EMAIL)
  const termsVersion = process.env.BETA_TERMS_VERSION?.trim()
  const retention = process.env.BETA_DATA_RETENTION_DAYS
  if (process.env.BETA_ENROLLMENT_ENABLED !== 'true' || !email.success || !termsVersion || termsVersion.length > 100 ||
    !retention || !/^[1-9]\d*$/.test(retention) || !Number.isSafeInteger(Number(retention))) return null
  return { contactEmail: email.data, termsVersion, dataRetentionDays: Number(retention) }
}
