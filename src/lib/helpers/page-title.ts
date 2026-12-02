import { formatMonth, isValidMonthParam, isValidYear, pathToMonth } from '@/lib/helpers/format'

// ルートレイアウトの title.template（'%s | ヤマワケ'）に差し込むページ固有部分を返す。
// 不正なパラメータでは undefined を返し、レイアウトの既定タイトルへフォールバックさせる。

export function monthPageTitle(year: string, monthParam: string): string | undefined {
  if (!isValidYear(year) || !isValidMonthParam(monthParam)) return undefined
  return formatMonth(pathToMonth(year, monthParam))
}

export function yearPageTitle(year: string): string | undefined {
  if (!isValidYear(year)) return undefined
  return `${year}年の月一覧`
}
