# yuzumoto-maker

ランダムグッズ交換の「譲求画像」をスマホから作るための静的 Web サイト。

ライブ会場などで配布されるランダムグッズ（缶バッジ・トレカ・アクスタなど）を、ファン同士で交換するときに使う「譲/求/交換済/不要」のマーカー付き画像を、公式ラインナップ画像から簡単に生成することを目的とする。

## 目指すこと

- 公式ラインナップ画像を取り込んで、タップでマーカー（譲 / 求 / 交換済 / 不要）と個数を配置
- 編集状態をブラウザに自動保存（`localStorage`）して、後から再編集できる
- 作業セットを複数持てる（例：ツアー A の缶バッジ、ツアー B のトレカなど）
- 仕上がりを PNG で書き出して SNS にそのまま貼れる
- 画像は一切サーバに送らない（完全クライアントサイド処理）

## スタック（予定）

- SvelteKit + `@sveltejs/adapter-static`（静的ビルド）
- TypeScript / Vitest
- デプロイ: S3 + CloudFront + Route53

## ステータス

初期セットアップ中。公開 URL やセットアップ手順は後続の Issue で整備する。

## 開発

必要環境: Node.js v22 系 / pnpm

```sh
pnpm install   # 依存インストール（初回）
pnpm dev       # 開発サーバ起動
pnpm test      # Vitest を1回実行
pnpm check     # svelte-check による型チェック
pnpm lint      # prettier + eslint チェック
pnpm format    # prettier で整形
pnpm build     # 静的ファイルを build/ に出力
pnpm preview   # build 済み成果物のローカル確認
```

## リポジトリ運用

- Issue / PR は `.github/` のテンプレートに沿って起票する
- 1 Issue = 1 PR を基本に、小さく分けて進める
- main への直接 push は行わない（feature ブランチ → PR）
