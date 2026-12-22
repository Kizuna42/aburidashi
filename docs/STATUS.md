# 現状と残件

Aburidashi の今の状態と、次にやることの正本です。作業を再開するときは最初にここを読み、作業を終えたら更新します。2026-12-23 時点の内容です。

## 今の状態

- 公開先: https://aburidashi.kizuna42.workers.dev （Cloudflare Workers の静的アセット。Worker のコードはなし）
- リポジトリ: https://github.com/Kizuna42/aburidashi （public、既定ブランチは `main`、ライセンスは MIT）
- CI は PR と main への push で lint・型検査・単体テスト・ビルド・E2E を実行する。各 Action は SHA で固定し、配布物にソースマップが入っていないことも検査する。
- テストは core の単体 1339 件、`packages/aburidashi` の単体 155 件、web の単体 124 件、Playwright の E2E 54 件。画像生成用 5 件は `SCREENSHOTS=1` のときだけ実行する。本番で同梱サンプルだけを確かめるには `pnpm --filter @aburidashi/web e2e:live e2e/samples.spec.ts e2e/i18n.spec.ts` を使う。
- `packages/aburidashi` に npm 用のライブラリと CLI がある（設計は [DESIGN.md](DESIGN.md) の 9 章）。npm には未公開で、配布の CI と README への記載はまだない。
- 検査範囲の詳細を日本語の画面と Markdown で読める。JSON の値は従来どおり。大量の印を含む原文と抽出した全文は区間ごとに表示し、同じ重要度の検出が 200 件を超える場合は 50 件ずつ切り替えられる。件数・全文コピー・書き出しは全件分。
- 収益化はまだしていない（[PRODUCT.md](PRODUCT.md) の段階 0）。
- アイデア選定で比べた他の案は、Git で追跡しない `docs/local/idea-selection.md` にある（この Mac の中だけ）。

## 本人の判断待ち

- **商標**: J-PlatPat で「アブリダシ」の称呼（類似）を、区分 9 と 42 で確認する。自動のブラウザは J-PlatPat に拒否されるので、本人が手で調べる。「あぶり出す」は普通の言葉なので、出願すると識別力がないと判断されるおそれがある。
- **独自ドメイン**: 取るかどうか。取る場合は Cloudflare の DNS に載せ、`wrangler.jsonc` に routes を足す。
- **main のブランチ保護**: 未設定。入れる場合は、必須のチェックを CI の `verify` にする。

## 次にやる候補

収益化の段階 1（[PRODUCT.md](PRODUCT.md) の「収益化の道筋」）を中心に、優先度の高い順に並べる。

1. 開発者向けの配布: npm パッケージ（`@aburidashi/core` と CLI）、SARIF を出す GitHub Action、MCP サーバー、Claude Code と Codex の読み込み前フック。
2. 発信: Zenn・Qiita の記事（差分レンダリング、IVS を誤検知しない不可視文字の検査）、英語での Show HN。
3. 検出の穴を埋める: 下の「既知の穴」。
4. Pro（買い切り）の準備: 一括検査と CSV の台帳、独自辞書、監査用の PDF レポート、PPTX と XLSX への対応。

## 既知の穴

利用者向けの限界（OCR がない、差分レンダリングは 100 ページまで、など）は [README.ja.md](../README.ja.md) の「限界」にある。ここには開発側の残件だけを置く。

- PDF: 文字の上に別の文字を重ね刷りする手口（overprint）と、その他の運び方を検出できない。注釈の `/Subj` と Popup は見ていない。
- PDF: 水平スケール（Tz）で区切られた語句は、つないだときに空白が消える。
- DOCX: 表の行やセルを包む `mc:AlternateContent` は読まない。
- PDF: スキャンの上に長めの文字（41 字以上）、大きめの文字、またはページの上下 8 分の 1 を除く範囲にページ番号以外の文字があると、画像だけのページと判定しない。背景画像の上の本文や題名と区別できないため。逆に、背景画像の端に小さな文字だけがあるスライドは、画像だけのページとして表示する。しきい値（25 %・80 %・40 字・行の高さ 1/25・上下 8 分の 1）は実際の文書で測っていない。
- PDF: 線や文字をタイリングパターンの画像で塗ったページは、画像のページに数えない。
- Markdown: 表の別々のセルや行にある閉じていないバッククォートが対になり、間のコメントをコード扱いにすることがある。
- DOCX の解析が Web Worker ではなくメインスレッドで動く。
- 画面外から引き込んだ注記が、罫線や表の線と重なることがある。

## 作業環境の注意

- Claude Code の sandbox では npm の TLS 接続と Chromium の起動が失敗する。install・E2E・`wrangler` は sandbox の外で動かす。
- 本人のシェルには `GH_TOKEN` が設定されている。gh に保存したトークンの権限を変えるときは `env -u GH_TOKEN -u GITHUB_TOKEN gh auth refresh ...` を使う。
- 負荷の高いマシンでは、時間に依存するテスト（巨大入力、zip bomb）が遅くなりやすい。上限は引数で小さくして試す。
