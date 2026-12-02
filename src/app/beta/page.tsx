import Link from 'next/link'
import { betaEnrollmentConfig } from '@/lib/auth/beta-config'
export const dynamic = 'force-dynamic'
export default function BetaPage() {
  const config = betaEnrollmentConfig()
  return <main id="main" className="mx-auto max-w-2xl space-y-6 px-5 py-10 text-sm leading-relaxed">
    <h1 className="text-2xl font-bold">限定βの利用条件とデータの取り扱い</h1>
    <p>本サービスは、運営が利用を許可したGoogleアカウント向けの試験提供です。一般登録・パートナー招待・課金・複数世帯の切り替えには対応していません。初回の家計作成はWebから行い、iOSでは作成後に同じアカウントでログインしてください。</p>
    <p>ログイン利用者は1人でも、家計の担当は「夫」「妻」の2担当です。支出を2等分する精算式は変わりません。表示名と既定の担当を保存します。家計データは空の状態で始まります。</p>
    <h2 className="text-lg font-bold">保存する情報・AIへの送信</h2>
    <p>アカウントの識別情報、表示名、担当、利用条件への同意、入力した収入・支出・繰越などの家計情報を保存します。AI診断を実行すると、対象月の家計情報や支出ラベル等をAI提供元のOpenAIへ送信します。氏名や連絡先など、診断に不要な個人情報を明細へ入力しないでください。</p>
    <p>試験提供のため、機能変更・受付停止・AI機能停止・世帯の利用停止を行う場合があります。計算結果やAIの回答は内容を確認してご利用ください。停止後の再開は運営へお問い合わせください。</p>
    {config ? <><p>データ保持期間は{config.dataRetentionDays}日です。削除・退会・データの取り扱いに関するご相談は、下記へご連絡ください。</p>
      <p>お問い合わせ：<a href={`mailto:${config.contactEmail}`} className="break-all underline">{config.contactEmail}</a></p><p className="text-xs text-sub-text">利用条件の版：{config.termsVersion}</p></>
      : <p>現在、新規受付は停止中です。受付条件・問い合わせ先・データ保持期間の設定が確定してから、新しい家計を作成できます。</p>}
    <Link href="/login" className="inline-block underline">ログイン画面へ</Link>
  </main>
}
