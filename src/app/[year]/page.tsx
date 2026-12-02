import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { Header } from '@/components/layout/header'
import { MonthlyListSection } from '@/features/monthly-list'
import { getMonthlySummaries } from '@/app/actions/monthly-summary'
import { isValidYear } from '@/lib/helpers/format'
import { requireAuth } from '@/lib/webauthn/session'
import { yearPageTitle } from '@/lib/helpers/page-title'

interface YearPageProps {
  params: Promise<{ year: string }>
}

export async function generateMetadata({ params }: YearPageProps): Promise<Metadata> {
  const { year } = await params
  return { title: yearPageTitle(year) }
}

export default async function YearPage({ params }: YearPageProps) {
  const { year } = await params
  const { householdId } = await requireAuth()

  if (!isValidYear(year)) {
    redirect('/')
  }

  const summariesResult = await getMonthlySummaries()
  if (!summariesResult.success) {
    throw new Error(summariesResult.error ?? '月別サマリーの取得に失敗しました')
  }
  const summaries = summariesResult.data ?? []

  return (
    <div key={householdId} className="app-shell">
      <Header />
      <main
        id="main"
        tabIndex={-1}
        className="mx-auto max-w-6xl px-4 py-5 sm:px-5 lg:py-8"
      >
        <MonthlyListSection summaries={summaries} year={Number(year)} />
      </main>
    </div>
  )
}
