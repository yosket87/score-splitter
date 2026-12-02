import { describe, it, expect } from 'vitest'
import { monthPageTitle, yearPageTitle } from '@/lib/helpers/page-title'

describe('monthPageTitle', () => {
  it('年月パラメータから「YYYY年M月」を返す', () => {
    expect(monthPageTitle('2026', '12')).toBe('2026年12月')
    expect(monthPageTitle('2026', '03')).toBe('2026年3月')
  })

  it('不正なパラメータでは undefined を返す', () => {
    expect(monthPageTitle('26', '12')).toBeUndefined()
    expect(monthPageTitle('2026', '13')).toBeUndefined()
    expect(monthPageTitle('2026', '3')).toBeUndefined()
  })
})

describe('yearPageTitle', () => {
  it('年パラメータから「YYYY年の月一覧」を返す', () => {
    expect(yearPageTitle('2026')).toBe('2026年の月一覧')
  })

  it('不正なパラメータでは undefined を返す', () => {
    expect(yearPageTitle('abcd')).toBeUndefined()
  })
})
