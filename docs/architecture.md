# アーキテクチャ・ディレクトリ構造

## ディレクトリ構造

```
score-splitter/
├── apps/ios/                    # SwiftUIクライアント・Xcodeプロジェクト
├── contracts/                   # iOS向けHTTP APIの通信契約
├── src/
│   ├── app/                      # Next.js App Router
│   │   ├── actions/              # Server Actions
│   │   │   ├── auth.ts           # 認証処理
│   │   │   ├── income.ts         # 収入CRUD
│   │   │   ├── expense.ts        # 支出CRUD
│   │   │   ├── carryover.ts      # 繰越CRUD
│   │   │   ├── copy-month.ts     # 月コピー機能
│   │   │   ├── monthly-summary.ts # 月次集計
│   │   │   ├── passkeys.ts       # パスキー認証
│   │   │   └── waitlist.ts       # ウェイトリスト登録
│   │   ├── login/                # ログインページ
│   │   ├── layout.tsx            # ルートレイアウト
│   │   ├── page.tsx              # ホームページ
│   │   └── globals.css           # グローバルスタイル
│   │
│   ├── components/
│   │   ├── entry-fields.tsx      # 収入/支出/繰越フォーム共通フィールド
│   │   ├── entry-section.tsx     # 収入/支出/繰越セクション共通UI
│   │   ├── layout/               # レイアウトコンポーネント
│   │   │   └── header.tsx
│   │   └── ui/                   # UIコンポーネント（shadcn/ui）
│   │
│   ├── features/                 # ドメイン機能
│   │   ├── income/               # 収入セクション
│   │   ├── expense/              # 支出セクション
│   │   ├── carryover/            # 繰越セクション
│   │   ├── add-entry/            # エントリ追加
│   │   ├── edit-entry/           # エントリ編集
│   │   ├── copy-month/           # 月コピー機能
│   │   ├── monthly-overview/     # 月次精算額の概要
│   │   ├── monthly-list/         # 年別の月一覧
│   │   ├── export-csv/           # CSVエクスポート
│   │   ├── passkey/              # パスキー設定・ログイン
│   │   └── waitlist-lp/          # 需要検証用LP
│   │
│   ├── lib/
│   │   ├── api/                  # D1直接アクセスのアダプター
│   │   │   ├── client.ts         # 旧HTTPクライアント（USE_MOCKS/切り戻し用）
│   │   │   ├── records.ts        # 収支データAPI
│   │   │   ├── sessions.ts       # セッションAPI
│   │   │   ├── passkeys.ts       # パスキーAPI
│   │   │   ├── copy-month.ts     # 月コピーAPI
│   │   │   ├── monthly-summary.ts # 月次集計API
│   │   │   └── login-attempts.ts # ログイン試行API
│   │   ├── helpers/                # ユーティリティ
│   │   │   ├── calculation.ts    # 計算ロジック
│   │   │   └── format.ts         # フォーマット関数
│   │   └── validations/          # バリデーション
│   │       ├── income.ts
│   │       ├── expense.ts
│   │       └── carryover.ts
│   │
│   ├── types/
│   │   └── index.ts              # 型定義
│   │
│   └── middleware.ts             # 認証ミドルウェア
│
├── tests/
│   ├── unit/                     # ユニットテスト
│   ├── integration/              # 統合テスト
│   ├── components/               # コンポーネントテスト
│   ├── e2e/                      # E2Eテスト
│   ├── mocks/                    # モック・フィクスチャ
│   └── setup.ts                  # テストセットアップ
│
├── cloudflare/
│   └── worker/                   # D1ドメイン関数・migration。HTTP入口は切り戻し用
│       ├── src/                  # root Workerと共有するD1ドメイン関数
│       │   └── index.ts          # 旧APIのHTTP入口（切り戻し用）
│       └── migrations/           # D1マイグレーション
│
├── public/                       # 静的アセット
│
└── 設定ファイル群
    ├── package.json
    ├── tsconfig.json
    ├── next.config.ts
    ├── vitest.config.ts
    ├── playwright.config.ts
    ├── eslint.config.mjs
    ├── postcss.config.mjs
    └── components.json
```

## アーキテクチャパターン

### SwiftUIクライアントと共通API

`apps/ios/`のiOSクライアントは`/api/v1`のRoute Handlerへ接続する。HTTP境界は`src/lib/mobile-api/`、業務処理とD1認可は既存の`cloudflare/worker/src/`を利用する。APIもNext.js/OpenNextと同じWorker内で実行し、WebのServer Actionsは既存の呼び出しを維持する。構成と初期版の範囲は[iOSクライアント](ios.md)、通信契約は[API v1](../contracts/mobile-api.md)を参照。

### Server Components + Server Actions

Next.js 16のApp Routerを使用し、Server ComponentsとServer Actionsを中心としたアーキテクチャを採用しています。

```
[クライアント] ─→ [Server Component] ─→ [Server Action] ─→ [OpenNext Worker]
                                                        └─→ [D1 binding]
```

本番・開発の通常経路は、rootのNext.js/OpenNext WorkerからD1 bindingへ直接アクセスする。`src/lib/api/` はドメイン別のデータ操作インターフェースを維持し、D1ドメイン関数は `cloudflare/worker/src/` と共有する。`USE_MOCKS=true` の場合だけ既存のHTTPクライアントとMSW経路へ切り替える。旧APIのHTTP入口（`cloudflare/worker/src/index.ts`）と設定は切り戻し用に安定稼働確認まで残す。

### レイヤー構成

1. **プレゼンテーション層**: `components/`
   - UI表示とユーザーインタラクション

2. **アプリケーション層**: `app/actions/`
   - ビジネスロジックとデータ操作

3. **ドメイン層**: `lib/helpers/`, `lib/validations/`
   - 計算ロジック、バリデーション

4. **インフラ層**: `lib/api/`, `cloudflare/worker/`
   - D1 binding経由のデータアクセス、共有D1ドメイン関数、認証補助。旧HTTP API入口はモック・切り戻し用

### 認証フロー

```
リクエスト
    ↓
middleware.ts（Cookie等による画面入口の確認）
    ↓
Server Action / RSC の認証境界
    ↓
D1 sessionのtoken・期限・実在householdを検証
Google方式は有効user・有効membership・失効世代も検証
    ↓
├── 有効 → householdId/person/authMethodの不変snapshot
└── 無効 → 認証拒否 / loginへ誘導
```

世帯対応の共通入口は `src/lib/household-context.ts`。middlewareやlayoutだけを認可境界とみなさず、データ操作ごとに認証済み世帯を渡す。householdIdは家計担当者のpersonとは別概念。Cookieのtokenや内部Bearerはクライアントコンポーネントへ渡さない。

Firebase認証の入口はServer Action `src/app/actions/firebase-auth.ts`。固定Origin/HostとID tokenを検証した後、D1のFirebaseドメインで本人・所属・失効世代を確認し、家計Cookieを発行する。`firebase_identities`のprojectId/UIDと内部users.idを分け、Google・Appleの明示的連携後も家計の利用者IDを維持する。公開設定はリクエスト内で取得する。詳細は[Google・Appleログイン](firebase-auth.md)を参照。

以下の直接Google OAuthは移行互換用で、Firebase設定が有効な環境では開始・callbackを停止する。

Google認証のドメインは`cloudflare/worker/src/oauth-attempts.ts`、`google-login.ts`、`google-migrations.ts`に分ける。OIDC署名の検証結果を受けた後、D1側で一度きりの試行・移行許可・現在の所属を確認する。`src/lib/api/google-auth.ts`がリクエスト内でDBを取得し、安全な固定エラーへ変換する。旧HTTPのsession作成はpassword/passkeyに限定し、任意のuserIdからGoogle sessionを作る入口にはしない。

未知の主体には家計sessionを作らず、短期の申請だけを返す。承認済みの移行は個人・主体・所属・sessionを同じbatchで確定する。本人の全端末失効はepochとOAuth試行の下限を進め、復旧は同じuserと過去の振込actorを維持して旧主体を失効する。Google tokensを家計sessionに使わない。詳細は[Google認証ADR](adr/0002-google-authentication.md)を参照する。

ブラウザの入口は`/api/auth/google/start`と`/api/auth/google/callback`。固定originと短期HttpOnly Cookieを照合し、試行claim、OIDC検証、D1の認可確定後に家計Cookieを発行する。未知の主体には`/auth/migration`で照合コードを表示し、家計Cookieは発行しない。設定画面の全端末ログアウトは、Cookieから取得した本人のsessionをServer Actionで失効する。

UI検証の疑似Googleはdevelopment・Node runtime・USE_MOCKSの全条件が揃うlocalhostだけで利用する。実際の署名/PKCE検証を通す疑似providerと既存のインメモリStoreを使い、SQL認可の検証は隔離D1で行う。本番成果物では環境変数にモック指定を与えても疑似認証を有効にしない。

認証前の内部HTTPは `/internal/auth/*`、パスキー管理と登録challengeはDB session必須の管理ルートへ分ける。認証challengeはNULL所属で、登録challengeは認証済み世帯に属する。短期httpOnly cookieで試行IDをブラウザへ紐づけ、期限・type・世帯/personと照合して原子的に消費する。署名検証失敗後はoptionsを取り直す。

全家計経路へのcontext伝播と0011は実装済み。月・年・設定画面はサーバー由来の世帯keyで状態を分け、非同期処理は画面の寿命を確認してからstorage・toast・再取得を更新する。振込pendingは世帯＋月のsessionStorageへ保存する。旧月キーは移管・再送せず、DBから解決した既存世帯との一致をサーバーが確認した画面だけで結果照会・解消する。

最終DB制約0012とローカル全体検証は完了。本番適用と旧入口停止は承認待ち。[認可設計](adr/0001-household-isolation.md)、[SQL台帳](household-data-paths.md)、[段階リリース手順](household-release-runbook.md)を参照。

## 限定βの世帯作成と停止

`household-enrollment.ts`は運営許可と用途限定チケットを検証し、世帯・管理者所属・同意・AI初期行・通常sessionを原子的に作成する。`household-lifecycle.ts`は監査行と同じstatementで世帯停止/再開・認可世代・session/lease失効を更新する。未所属ticketは通常認可には使わない。AIは外部呼出しの各試行前に`ai-budget.ts`で共有予算を予約する。公開条件は[限定β運用手順](invited-beta-release-runbook.md)を参照。
