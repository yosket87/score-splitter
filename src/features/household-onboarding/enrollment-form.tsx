'use client'
import Link from 'next/link'
import { useActionState } from 'react'
import { useRouter } from 'next/navigation'
import { enrollHousehold } from '@/app/actions/household-enrollment'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function EnrollmentForm() {
  const router = useRouter()
  const [state, action, pending] = useActionState(async (previous: Awaited<ReturnType<typeof enrollHousehold>>, form: FormData) => {
    const result = await enrollHousehold(previous, form)
    if (result.destination) router.replace(result.destination)
    return result
  }, {})
  return <form action={action} className="space-y-5">
    <div className="space-y-2"><label htmlFor="displayName" className="text-sm font-bold">あなたの表示名</label>
      <Input id="displayName" name="displayName" autoComplete="nickname" required maxLength={60} placeholder="家計で使う名前" disabled={pending} />
      <p className="text-xs text-sub-text">家計の担当名とは別に保存します。</p></div>
    <fieldset className="space-y-3" disabled={pending}><legend className="text-sm font-bold">入力時の既定の家計担当</legend>
      <div className="flex gap-6"><label className="flex items-center gap-2"><input type="radio" name="defaultPerson" value="husband" required defaultChecked />夫</label>
        <label className="flex items-center gap-2"><input type="radio" name="defaultPerson" value="wife" />妻</label></div>
      <p className="text-xs leading-relaxed text-sub-text">どちらの担当の明細も入力できます。精算は、これまで通り夫・妻の2担当で支出を2等分して計算します。</p>
    </fieldset>
    <label className="flex items-start gap-3 text-sm leading-relaxed"><input type="checkbox" name="termsAccepted" required disabled={pending} className="mt-1" />
      <span><Link href="/beta" target="_blank" className="underline">限定βの利用条件とデータの取り扱い</Link>を確認し、同意します。</span></label>
    {state.error && <p role="alert" className="text-sm text-destructive">{state.error}</p>}
    <Button type="submit" className="w-full" disabled={pending || !!state.destination}>{pending ? '家計を作成しています…' : '空の家計を作成する'}</Button>
  </form>
}
