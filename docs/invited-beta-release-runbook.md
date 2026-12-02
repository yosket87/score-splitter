# 許可制βの公開・停止・復旧手順

Issue #104のローカル実装。実在アカウントの許可、本番migration・配備・β公開・remote復旧演習は未実施。#103の既存2名の移行・旧認証終了の完了証跡を公開前に確認する。

## 公開条件

- 実際の問い合わせ先、データ保持期間、利用条件版、招待対象・件数、世帯別AI上限、全体の日次AI予算、提供元のモデル単価、監視担当と通知先を確定する。
- `BETA_ENROLLMENT_ENABLED=true`、`BETA_CONTACT_EMAIL`、`BETA_TERMS_VERSION`、`BETA_DATA_RETENTION_DAYS`が揃うまで新規作成は拒否される。これらはリクエスト内で読み出す。架空の窓口で公開しない。
- 単一所属、初回作成はWeb、家計担当は夫/妻の2枠、従来の精算式。パートナー招待・一般登録は含めない。担当変更による過去明細の付け替えは行わない。
- 0016は許可・短命チケット・同意・監査・世帯状態、0017はAI予算の追加。既存値を維持する互換migrationだが、0017直後の実AIは停止状態。既存利用者のAIを含め、確認済み単価と予算を設定してから有効化する。
- 全体AI予算と停止は[AI運用手順](ai-budget-operations.md)。インフラ請求を含むサービス運用予算も別途決め、提供元の費用監視と照合する。アプリ内AI予約だけで総請求の厳密な上限を保証しない。

## 配備前

最新SHAのテスト・lint・型・ビルド・E2Eと独立レビューを確認。固定開発Worker/D1のbindingとmigration適用状態を実照合してから検証する。本番は[配備手順](deployment.md)のバックアップ・対象HEAD・復元検証・明示承認に従う。schema登録は32業務表、追加表を含む全値/DDL/FKの復元を照合する。

Cloudflare公式`cf` 1.0.0-beta.17の`cf migrate --dry-run`で、既存の`migrations_dir`に手動移行が必要なことを確認した。今回CLI導入に伴う依存/CI一括置換はせず、既存の環境/DB照合・非公開SQLファイル転送を行うWranglerアダプターを継続する。remote操作は今回行っていない。

## 参加許可

利用者はGoogleでログインし、未許可時に表示される照合コードを運営へ伝える。運営は信頼できる連絡経路で対象者を確認する。メール一致やコード所持だけで本人と判断しない。管理入力/出力はGit外の権限600ファイルに置く。コード、UID、トークンをコマンド引数やログへ出さない。

まず`{"code":"利用者の照合コード"}`を非公開入力へ保存し、環境と実DB UUIDを明示して申請を取得する。

```bash
npm run household:admin -- inspect-enrollment --env dev --confirm-database <開発DB UUID> --input-file /private/path/request.json --output-file /private/path/inspection.json
```

確認結果のrequestIdとcode、`approvedBy`、`confirmationRef`、`expiresAt`（現在より未来・7日以内のISO時刻）を別の非公開入力へ保存する。

```bash
npm run household:admin -- approve-enrollment --env dev --confirm-database <開発DB UUID> --input-file /private/path/approval.json
```

許可は検証済み申請のFirebase project＋UIDへ固定され、Googleログインの再実行時にのみ作成チケットを発行する。Appleで新規β作成はできない。既存家計移行/復旧の承認との同時利用は拒否する。許可取消は`revoke-enrollment`へ`permitId`、`actor`、`reason`を指定。取消・期限切れ後は新しい申請で再承認でき、旧チケットは再利用できない。

同じGoogleで再ログインし、表示名・家計担当・利用条件を確認する。10分以内（認証token期限が短い場合はその期限まで）に作成する。作成は世帯・個人・所属・AI初期行・同意・許可消費・sessionの単一batch。二重送信は家計を増やさず、応答不明なら同じGoogleで再ログインする。未所属チケットで通常家計APIは利用できない。

iOSではWebで初回設定後、同じアカウントでログインする。CSV/月コピー/AIはWebで利用する。

## 世帯停止・再開

`inspect`へ`householdId`を渡して状態と`accessEpoch`を非公開ファイルへ取得する。`suspend`/`resume`の入力は`householdId`、取得した`expectedEpoch`、`actor`、`reason`。対象・環境・DBを都度照合する。

```bash
npm run household:admin -- inspect --env dev --confirm-database <開発DB UUID> --input-file /private/path/household.json --output-file /private/path/state.json
npm run household:admin -- suspend --env dev --confirm-database <開発DB UUID> --input-file /private/path/suspension.json
```

監査INSERTと世帯状態・認可世代更新、全session削除・AI lease消去は同一statement。家計の直接書込もDBで拒否する。他世帯を止めない。再開は再確認した世代を指定し、`resume`を実行する。再開で古いCookie/Bearer・古いAI実行を復活させない。本人は再ログインする。

受付全体の停止は`BETA_ENROLLMENT_ENABLED=false`。AI全体の停止はAI運用CLIの`control.enabled=0`。世帯停止とは別々に操作する。既に外部へ送信済みのAI請求は取り消せない。

## 障害特定と復旧演習

- AIログはhousehold ID・request ID・段階・結果・所要時間・利用量のみ。家計本文・メール・token・モデル応答・エラー本文は記録しない。未所属の認証障害は認証段階で切り分ける。
- 固定開発の隔離fixture2世帯で、片方停止→既存session/直接書込/進行中AI保存の拒否→もう一方継続→再開→再ログインを確認する。
- 新規作成途中の障害は全rollbackを確認。最終session発行失敗でも孤立した家計・所属・消費済み許可が残らないことを確認する。
- 復元はまず新規受付とAIを停止し、対象世帯を停止する。バックアップを別の隔離D1へ復元し、全表全値・schema・FK・世帯分離を照合する。復元したDBの過去sessionは再利用させず、対象世帯のsession削除/世代更新後に再開する。
- 過去の停止を知らない古いコードへ戻さない。追加表を消すdown migrationは行わず、互換版が確認できなければ停止を維持して前進修正する。
- 実施SHA、Worker Version/binding、DB UUID、適用migration、バックアップ照合、停止・復旧結果を非公開証跡と公開可能な要約に分けて記録する。ローカル成功をremote成功と記録しない。
