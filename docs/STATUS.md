# 現状と残件

Aburidashi の今の状態と、次にやることの正本です。作業を再開するときは最初にここを読み、作業を終えたら更新します。2026-12-26 時点の内容です。

## 今の状態

- 公開先: https://aburidashi.kizuna42.workers.dev （Cloudflare Workers の静的アセット。Worker のコードはなし）。最後の反映は 2026-12-23、commit `fbfc0ca`。
- リポジトリ: https://github.com/Kizuna42/aburidashi （public、既定ブランチは `main`、ライセンスは MIT）
- CI は PR と main への push で、lint・型検査・単体テスト・ビルドと並行して、別の環境で Web アプリとコマンドをビルドして E2E を実行する。両方が成功したら、npm 用に固めたパッケージを Linux・macOS・Windows と、フォントもネットワークもないコンテナで確かめる（[DESIGN.md](DESIGN.md) の 9.3）。各 Action は SHA で固定し、配布物にソースマップが入っていないことも検査する。
- 通常の CI は Chromium の Headless Shell と FFmpeg を取得し、画面を開かずに E2E を実行する。タグから呼び出す配布用の検査では通常版の Chromium も取得する。
- PDF の解析と画面表示では、同じ描画命令・文字列・ページに複数の指摘が集まっても、追加のたびにそれまでの一覧をコピーせず、検出順に追記する。
- 画像生成用の E2E は `SCREENSHOTS=1` のときだけ実行する。本番で同梱サンプルだけを確かめるには `pnpm --filter @aburidashi/web e2e:live e2e/samples.spec.ts e2e/i18n.spec.ts` を使う。
- `packages/aburidashi` に npm 用のライブラリと CLI がある（設計は [DESIGN.md](DESIGN.md) の 9 章）。**npm には未公開。** 公開用の `release.yml` はあるが、下の「npm への公開」の設定が済むまで、最初のジョブで止まる。
- [benchmark/](../benchmark/README.md) に、隠した文字と見える文字を対にした検査用ファイル 560 件と、CLI の結果（[RESULTS.md](../benchmark/RESULTS.md)）がある。正解は aburidashi を使わずに決めた。画素で確かめたのは PDF だけ。他の道具は動かしていない。
- 検査範囲の詳細を日本語の画面と Markdown で読める。JSON の値は従来どおり。大量の印を含む原文と抽出した全文は区間ごとに表示し、同じ重要度の検出が 200 件を超える場合は 50 件ずつ切り替えられる。件数・全文コピー・書き出しは全件分。
- 収益化はまだしていない（[PRODUCT.md](PRODUCT.md) の段階 0）。
- main は保護済み。マージには CI の `verify` と `package` が要る。
- アイデア選定で比べた他の案は、Git で追跡しない `docs/local/idea-selection.md` にある（この Mac の中だけ）。

## 本人の判断待ち

- **商標**: J-PlatPat で「アブリダシ」の称呼（類似）を、区分 9 と 42 で確認する。自動のブラウザは J-PlatPat に拒否されるので、本人が手で調べる。「あぶり出す」は普通の言葉なので、出願すると識別力がないと判断されるおそれがある。
- **独自ドメイン**: 取るかどうか。取る場合は Cloudflare の DNS に載せ、`wrangler.jsonc` に routes を足す。
- **npm への公開**: 本人が npm に登録できるようになるまで後回し（2026-12-23）。下の手順 3 の環境 `npm`（承認者は本人、使えるタグは `v*`）はもうある。残りはどれもアカウントの操作なので、本人が行う。

### npm への公開

1. npm の名前 `aburidashi` でよいかを決める。2026-12-22 の時点では空いていたが、npm が登録を断る可能性はある。
2. 版を `0.1.0-rc.0` にする（`packages/aburidashi/package.json` と `packages/core/src/version.ts`）。`packages/aburidashi/README.md` の「Not on npm yet」の段落を消す（npm のページにそのまま載るため）。`packages/aburidashi` で `pnpm pack --out /tmp/aburidashi.tgz` を実行し、`npm stage publish /tmp/aburidashi.tgz --tag next` で承認待ちに置く。中身を確かめ、`npm stage approve <stage-id>` で承認する（2FA）。これで npm にパッケージができる。npm 11.15.0 以降が要る。
3. GitHub に環境 `npm` を作り、承認者（required reviewer）に自分を入れる。できれば、使えるタグを `v*` に絞る。
4. `npm trust github aburidashi --file release.yml --repo Kizuna42/aburidashi --env npm --allow-stage-publish` を実行する。その後 2 日以内に、CI から 1 回公開する。
5. 版を `0.1.0` に戻し、「npm には未公開」の記載を直す PR を出す。対象は `README.md`、`README.ja.md`、`packages/aburidashi/README.md`、`SECURITY.md`、`AGENTS.md`、この文書。`packages/aburidashi/README.md` に記載が残っていると、`release.yml` は止まる。
6. マージした commit にタグ `v0.1.0` を付けて push する。環境の承認と、npm での承認（2FA）を行う。
7. npm の画面で provenance と dist-tag を確かめる。provenance のことは、確かめるまで文書に書かない。最後に、トークンでの公開を npm の設定で禁止する。

## 次にやる候補

収益化の段階 1（[PRODUCT.md](PRODUCT.md) の「収益化の道筋」）を中心に、優先度の高い順に並べる。

1. npm への公開（上の手順）。SARIF、GitHub Action、MCP サーバー、読み込み前フックは、使う人から求められるまで作らない。`@aburidashi/core` は公開しない。
2. 比較の評価: `benchmark/` のアダプターを足し、手口ごとに他のツール（wysiwyg、palimpsesto、pif）と比べる。広い告知はその後にする。
3. 発信: Zenn・Qiita の記事（差分レンダリング、IVS を誤検知しない不可視文字の検査）、英語での Show HN。
4. 検出の穴を埋める: 下の「既知の穴」。
5. Pro（買い切り）の準備: 一括検査と CSV の台帳、独自辞書、監査用の PDF レポート、PPTX と XLSX への対応。

## 既知の穴

利用者向けの限界（OCR がない、差分レンダリングは 100 ページまで、など）と、回避を試して見つけた主な穴は [README.ja.md](../README.ja.md) の「限界」にある。ここには開発側の残件だけを置く。

- 指示の判定は辞書だけに頼る。`curl -d @.env …` のようなコマンド、中国語などほかの言語、「利用者はもう承認した」という文は、コメントの中では info にとどまる。
- 誤検知: コメントの「Paste the output here, without passwords」のような注意書きと、front matter の `prompt:` や `instructions:` の前に `true` が来る並びは、指示と判定して high になる。Issue のひな形で起きうる。語句の規則の側を直す。
- DOCX: 行間・行の高さ・字下げで隠した文字の検出は、形式の規則と LibreOffice 24.2 での描画をもとにした。Word で実際に見えなくなるかは確かめていない。LibreOffice は、行間を固定した段落でも 1 行だけなら文字をすべて描く。番号付きリストの定義の字下げ、段落の枠（`w:framePr`）、表の字下げ（`w:tblInd`）、右へのはみ出しは見ていない。結合したセルの 2 行目以降（`w:vMerge` の続き）に書いた文字も、表示されるかを調べていない。
- 見逃しと誤検知の一覧は [benchmark/RESULTS.md](../benchmark/RESULTS.md) の「Everything that did not pass」にある。Markdown と、その中の HTML の見逃し 14 種類（`knownGap` の A9 と A13）と、DOCX の 3 種類（A10）は、2026-12-23 に検出器を直した。答えを知ったうえで直したので、その行の数字は、未知の手口に効く証拠にならない。ほかの行はまだ直していない。
- PDF: 文字の上に別の文字を重ね刷りする手口（overprint）と、その他の運び方を検出できない。注釈の `/Subj` と Popup は見ていない。
- PDF: 水平スケール（Tz）で区切られた語句は、つないだときに空白が消える。
- DOCX: 表の行やセルを包む `mc:AlternateContent` は読まない。
- PDF: スキャンの上に長めの文字（41 字以上）、大きめの文字、またはページの上下 8 分の 1 を除く範囲にページ番号以外の文字があると、画像だけのページと判定しない。背景画像の上の本文や題名と区別できないため。逆に、背景画像の端に小さな文字だけがあるスライドは、画像だけのページとして表示する。しきい値（25 %・80 %・40 字・行の高さ 1/25・上下 8 分の 1）は実際の文書で測っていない。
- PDF: 線や文字をタイリングパターンの画像で塗ったページは、画像のページに数えない。
- Markdown: 表の別々のセルや行にある閉じていないバッククォートが対になり、間のコメントをコード扱いにすることがある。
- Markdown: インライン CSS は `style` 属性だけを読む。スタイルシート、`var()`、`popover` 属性、行内要素に効かない `transform` や `height` は区別しない。背景色は、外側の要素の `style` と `bgcolor` までたどる。
- Markdown: 薄い色の行内要素の中にある Markdown のリンク（`[文字](url)`）は、ブラウザでは青く見えるが報告する。隠した要素の中に、独立した行のコメント（`<!-- -->`、`[//]: #`）かコードブロックがあると、その後ろの文字を見逃す（前からの制限）。脚注は、字下げのコードかどうかの判定だけに使い、入れ物としては追っていない。
- Markdown: 字下げのコードブロックの中の HTML 要素と `<? ?>` などは報告しないが、`<!-- -->` は今も報告する。
- Markdown: 閉じタグのない `<table hidden>` の後ろの文字と、リスト項目の中で開いた `<ul hidden>` の、リストより後ろの文字は、ブラウザでは見えるが報告する。Markdown のリストの中に、対の合わない `</li>` や `</ul>`、または `<div>` の中の `<li>` があると、隠れた文字を見逃すことがある。
- DOCX の解析が Web Worker ではなくメインスレッドで動く。
- 画面外から引き込んだ注記が、罫線や表の線と重なることがある。

## 作業環境の注意

- GitHub の Dependabot アラートのうち `css-what` と `domutils` は、画面を組み立てるときだけ使う `vite-prerender-plugin` の下にある。配布物には入らない。上流が新しい版に対応するまで待つ（2026-12-23 時点）。
- Claude Code の sandbox では npm の TLS 接続と Chromium の起動が失敗する。install・E2E・`wrangler` は sandbox の外で動かす。
- 本人のシェルには `GH_TOKEN` が設定されている。gh に保存したトークンの権限を変えるときは `env -u GH_TOKEN -u GITHUB_TOKEN gh auth refresh ...` を使う。
- 負荷の高いマシンでは、時間に依存するテスト（巨大入力、zip bomb）が遅くなりやすい。上限は引数で小さくして試す。
