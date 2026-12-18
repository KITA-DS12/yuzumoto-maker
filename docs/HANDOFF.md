# HANDOFF — yuzumoto-maker

別マシンや後日のセッションで、このプロジェクトを「ゼロから説明しなくても」再開できるようにするためのハンドオフ資料。別マシンで Claude Code を起動したら、最初にこのファイルを読ませて続きを依頼してほしい。

> 更新ルール: 進捗が進んだら最新状況の節だけ適宜追記・差し替える。古い決定事項は履歴として残す。

---

## 1. プロジェクト目的

ライブ会場などで配布されるランダムグッズ（缶バッジ・トレカ・アクスタなど）を、ファン同士で交換するために SNS に投稿する「譲求画像」を、スマホから手早く作るための静的 Web サイト。

公式のラインナップ画像をアップロードし、その上に「譲 / 求 / 交換済 / 不要」のマーカーと個数（x1, x2 ...）を重ねて PNG として書き出す、という用途に特化する。

## 2. スコープと機能方針

MVP で狙う機能:

- 画像アップロード（1 枚）
- 画像上タップでマーカーを配置
- マーカー種別: `offer`（譲・青）/ `want`（求・赤）/ `done`（交換済・緑）/ `exclude`（不要・グレー × ）
- 各マーカーに個数（整数、± で増減）
- マーカーの移動・削除
- `localStorage` に自動保存、複数の作業セット（プロジェクト）を持てる
- 仕上がりを PNG で書き出して SNS に添付できる

明示的に out of scope:

- サーバサイド処理（画像を外部に送らない。完全クライアントサイド）
- ユーザー認証・共有機能
- ネイティブアプリ（モバイル Web のみ）

## 3. 技術スタック

- **SvelteKit 3.x / Svelte 5 / TypeScript 6**
- **Vite 8**
- **Vitest 5**（ユニットテスト、`src/**/*.{test,spec}.ts` を拾う）
- **`@sveltejs/adapter-static`**（完全静的ビルド、`build/` に出力）
- **pnpm**（パッケージマネージャ固定、`packageManager` は未指定だが pnpm 前提）
- **Node.js v22 系**（`.npmrc` に `engine-strict=true`）
- ESLint / Prettier（scaffold デフォルト設定）

## 4. デプロイ構成

- **AWS S3 + CloudFront + Route53**
- **サブドメイン**: `yuzumoto.mu-k.net`（ベース `mu-k.net` は Route53 ホストゾーン済み前提）
- **ACM 証明書**: CloudFront 用なので **us-east-1 必須**
- **IAM**: GitHub Actions 用ユーザー（アクセスキー + Secrets で連携）
- **AWS 操作方式**: AWS CLI（`brew install awscli`）。ユーザーの選好、Console のクリック作業は選ばなかった
- GitHub Actions で `main` への push → build → S3 sync → CloudFront invalidation

## 5. 設計のコア決定

### 5.1 マーカーの座標保持

マーカーは画像の **相対座標 `(xRatio, yRatio)` ∈ [0, 1]** で保持する。表示サイズが変わってもマーカー位置がズレないようにするため。

- 変換ユーティリティ: `src/lib/coords.ts`
  - `toRatio(point, size)` — ピクセル → 相対（clamp01）
  - `toPixel(ratio, size)` — 相対 → ピクセル（clamp01）
  - `size.width <= 0 || size.height <= 0` のときは throw
- テスト: `src/lib/coords.spec.ts`（TDD で Red → Green、10 ケース）

### 5.2 データモデル（予定）

```ts
type Project = {
  id: string;
  name: string;
  imageDataURL: string; // 長辺リサイズ後の data URL
  createdAt: number;
  updatedAt: number;
  markers: Marker[];
};

type Marker = {
  id: string;
  xRatio: number;
  yRatio: number;
  kind: 'offer' | 'want' | 'done' | 'exclude';
  count: number;
};
```

### 5.3 その他

- 画像は `localStorage` 容量制限（5〜10 MB 目安）を踏まえ、アップロード時に **長辺 2000px にリサイズ**してから保存
- iOS Safari プライベートブラウジングで `localStorage` 書き込みが失敗する場合は、エラーを握りつぶさず UI に表示する
- PNG 書き出しは Canvas API を直接使う（`html2canvas` は使わない）
- タッチ操作精度のため、マーカー選択時のヒット領域は見た目より広めに取る

## 6. PR 分割計画（マイルストーン単位）

**基本方針**: 1 Issue = 1 PR、小さく分けて進める。TDD First。main 直接 push 禁止。

### M1: 公開 URL で空ページが見えるまで

- [x] **PR #2** (Issue #1): リポジトリ基盤整備（`.gitignore`, `.editorconfig`, Issue/PR テンプレート, README 骨子）
- [x] **PR #4** (Issue #3): SvelteKit + Vitest scaffold、`coords` を TDD サンプルで実装
- [ ] **PR #? ** (Issue 未作成): AWS インフラ手順書 `docs/infra-setup.md`（S3 / ACM / CloudFront / Route53 / IAM の aws CLI コマンドを並べる）
- [ ] **PR #? ** (Issue 未作成): GitHub Actions デプロイ workflow（`.github/workflows/deploy.yml`、main push で S3 sync + invalidation）

### M2〜M5（アプリ本体）

- M2: 画像アップロード + マーカー配置 UI（タッチ、種別切替、個数 ± ）
- M3: `localStorage` 永続化 + 複数プロジェクト管理
- M4: PNG 書き出し + ダウンロード/共有導線
- M5: スマホ UI 調整、マーカー移動/削除の操作性改善

## 7. 現在の進捗（最終更新時点）

### 完了

- Implementation Plan ユーザー承認済み
- リポジトリ clone 済み（`/Users/kita/src/github.com/KITA-DS12/yuzumoto-maker`）
- PR #2（Issue #1）作成済み、未マージ: https://github.com/KITA-DS12/yuzumoto-maker/pull/2
- PR #4（Issue #3）作成済み、未マージ: https://github.com/KITA-DS12/yuzumoto-maker/pull/4
  - ベース: `feat/repo-bootstrap`（← PR #2 のブランチ）
- `pnpm install` / `pnpm test` / `pnpm build` 動作確認済み（別マシンでは再度 `pnpm install` 必要）

### 未着手の次タスク（優先順）

1. **AWS インフラ手順書**（Issue + PR #?）
   - `docs/infra-setup.md` に aws CLI 手順を並べる
   - 対象: S3 バケット (`yuzumoto.mu-k.net`) / ACM (us-east-1) / CloudFront OAC / Route53 / IAM
2. **GitHub Actions デプロイ workflow**（Issue + PR #?）
   - `.github/workflows/deploy.yml`
   - 必要な Secrets: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
3. M2 以降（アプリ UI 本体）

### 既知の注意点

- PR #4 のベースが `feat/repo-bootstrap` になっているので、**PR #2 を先にマージしてから PR #4** の順でマージする。もしくは PR #4 のベースを main に差し替える（その場合は PR #4 の diff に PR #2 の内容が合流する）
- リポジトリは **public**。公開してまずい情報（AWS アカウント ID、秘密鍵、個人情報など）は書かないこと
- `.vscode/extensions.json` はユーザーのグローバル `.gitignore` で除外されているため追跡していない

## 8. ユーザー側で必要な作業（AWS）

Claude からはできない / ユーザーがやる必要がある作業。

1. **AWS CLI セットアップ**: `brew install awscli` → `aws configure`（アクセスキー入力）
2. **S3 バケット作成**: `yuzumoto.mu-k.net` 名で（サブドメインと同名が後段で楽）
3. **ACM 証明書**: **us-east-1** で `yuzumoto.mu-k.net`（or `*.mu-k.net`）を発行、DNS 検証
4. **CloudFront ディストリビューション**: Origin を S3 (OAC)、デフォルトルートオブジェクト `index.html`、SPA fallback で 404 を `/index.html` にマップ
5. **Route53**: `mu-k.net` ホストゾーンに `yuzumoto` の A/AAAA alias レコードを CloudFront 向けに追加
6. **IAM ユーザー作成**: GitHub Actions 用（S3 sync + CloudFront invalidation のみの最小権限）、アクセスキー発行
7. **GitHub Secrets 登録**: `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`

これらの手順書は上記 M1 の残タスクで `docs/infra-setup.md` にまとめる予定（Claude が執筆）。

## 9. リポジトリ運用ルール（CLAUDE.md 由来の主要ルールの要約）

- **Implementation Plan 承認フロー**: 実装前に Plan を提示し、`y` を取るまで実装しない
- **1 変更 = 1 コミット**、Conventional Commits（日本語）
- **AI/Claude の痕跡を残さない**（`Co-Authored-By: Claude` 等のトレーラー・本文の言及を禁止）
- **Issue / PR は `.github/` のテンプレートに沿って必須項目を全て埋める**
- **feature ブランチ → PR、main 直 push 禁止**
- **TDD First**（Red → Green → Refactor）、UI スタイル・ドキュメント・dependency bump のみは例外
- **コードレビュー出力は `docs/reviews/<slug>-<YYYYMMDD>.md`**、指摘には `path:LINE` を必ず付ける

## 10. 別マシンで再開する手順

```sh
# 1. clone
gh repo clone KITA-DS12/yuzumoto-maker
cd yuzumoto-maker

# 2. 最新のハンドオフを取得（このブランチ）
git fetch origin
git switch docs/handoff   # or: このファイルが main にマージ済みなら main でOK

# 3. 依存インストール & 動作確認
pnpm install
pnpm test
pnpm build

# 4. Claude Code を起動して、最初にこう依頼する:
#    > docs/HANDOFF.md を読んで、未着手タスクから続きを進めてほしい
```

必要なら別マシン側でも:

- `brew install gh && gh auth login`
- `brew install awscli && aws configure`（AWS 作業まで一気にやるなら）

## 11. このハンドオフを更新するとき

- 大きな決定が変わったら、該当節を書き換え、「6. PR 分割計画」と「7. 現在の進捗」は必ず更新する
- マイルストーンが 1 つ完了したら、完了した PR を「完了」節に、次のタスクを「未着手の次タスク」の先頭に差し替える
- 古い決定の経緯を残したい場合は、節末に「履歴」小節を追記する形で
