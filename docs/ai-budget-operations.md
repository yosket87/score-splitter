# AI費用予算の運用

## 公開前の設定

0017は全体AIを停止し、予算と単価を未設定で作成する。実際のOpenAI通信は既存世帯を含め全経路で、D1上の設定・共有費用予約・世帯停止状態・有効な診断リースを確認する。外部通信を行わないmockは対象外。単価や運用予算を推測して有効にしない。

金額単位はnano USD（1 USD = 1,000,000,000 nano USD）、単価は1 tokenあたり。公式料金の「100万tokenあたりUSD」を1,000倍するとnano USD/tokenになる。モデル名は完全一致で登録し、入力・出力とも正の整数で設定する。小数は切り上げる。キャッシュ割引は予約に織り込まない。公式料金確認日・参照URLを設定理由に残す。

各試行の入力予約は送信JSONのUTF-8バイト長＋4,096 tokenの枠分、出力上限は4,096 token。SDK内部再試行は無効で、アプリの構造化出力再試行も別予約を取得する。usageを取得できた場合のみ入力・出力token数で精算する。モデル応答本文・家計本文・メール・認証tokenはログに出さない。

## CLI

既存Wrangler構成の移行状況を確認し、未移行なら `~/.local/bin/cf migrate --dry-run` で差分を確認する。本CLIは移行完了まで、既存 `google-auth-admin.mjs` の環境・DB照合済みSQL境界を共有する。CLI導入だけを理由に既存CI・設定を置換しない。本手順のコマンドは配備・migrationを実行しない。

運営入力を権限600のJSONファイルに保存する。`actor` に操作者、`reason` に承認・単価照合記録などを記載する。世帯IDや予約IDを含むファイルも非公開で扱う。

```sh
node scripts/ai-budget-admin.mjs inspect --env dev --confirm-database <開発D1-UUID> --output-file /tmp/ai-budget-inspection.json
node scripts/ai-budget-admin.mjs apply --env dev --confirm-database <開発D1-UUID> --input-file /tmp/ai-budget-operation.json
```

本番は `--env production` と承認済み本番D1 UUIDを指定する。設定のDB bindingと実DB一覧のUUID/名前を照合し、不一致は拒否する。入力ファイルは既存ファイルの公開権限を継承せず、出力は新規ファイルだけに600で保存する。操作は単一INSERTとDB triggerで設定変更・監査記録を同時確定する。

入力の共通形式:

```json
{
  "command": "control",
  "actor": "操作者の識別子",
  "reason": "公開承認・予算決定の記録参照",
  "payload": { "enabled": 0, "dailyLimitNanoUsd": 1000000000 }
}
```

上記金額は構文例であり、公開予算の提案値ではない。操作ごとのpayload:

| command | payload | 目的 |
|---|---|---|
| `control` | `enabled: 0 または 1`, `dailyLimitNanoUsd: 正の整数` | 全体停止・再開、UTC日次予算 |
| `price` | `model: 完全一致名`, `inputNanoUsdPerToken: 正の整数`, `outputNanoUsdPerToken: 正の整数` | 確認済み単価。既存予約の単価は変更しない |
| `household-limit` | `householdId`, `dailyLimit: 0〜10000` | UTC日次リース取得上限。未設定は既存20回、0は停止 |
| `reconcile` | `reservationId`, `confirmedActualNanoUsd: 0以上の整数`, `providerBillingVerified: true` | 未精算予約の確認後精算 |

`inspect` の共有確保額は `actual_nano_usd` があれば実額、なければ最大予約額の合計。未知予約の件数と予約IDを確認できる。通知先・監視間隔は運営で決定し、公開記録に残す。急増、残予算不足、不明予約増加、提供元料金変更、世帯停止違反の疑いがある場合は `control.enabled=0` を適用する。既に送信済みの処理の請求は停止で取消されない。

## 不明な予約の照合

timeout、クラッシュ、SDK parse失敗、usage欠落、usageが予約上限を超えた場合は予約を残す。経過時間だけで解放しない。再試行は既存予約と別に予約するため、不明予約が積み上がれば安全側に停止する。

1. 全体AIを停止して新規送信を止める。
2. `inspect` で日時、世帯、処理、モデル、予約額を確認する。提供元の請求明細・利用量と照合し、記録参照を残す。
3. 請求が確定した予約だけ `reconcile` を実行する。請求なしが確認できた場合のみ0にする。請求不明のまま0へ精算すると予算超過を招く。
4. CLIは既に精算した予約の再精算、予約額を超える手動精算を拒否する。超過請求は全体停止を維持して原因と単価・入力枠を修正し、別の運営照合で扱う。
5. 設定・共有額を再確認してから再開する。停止中の世帯の予約も請求照合は可能。

この予算は設定単価に基づくアプリ内のAI通信費管理で、Cloudflare等を含む請求総額の保証ではない。提供元の請求・利用上限、Cloudflare監視と併用する。データ保持・問い合わせ先・通知先・最終予算の確定はβ公開条件として別途記録する。

CLI移行確認: 本作業で`cf migrate --dry-run`を実行し、既存`migrations_dir`の手動移行が必要なことを確認した。今回の機能追加では既存の安全なWranglerアダプターを継続し、依存/CIを一括置換しない。
