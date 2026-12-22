# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Do not open a public issue.

Include the version of the browser, or of Node.js and the package, the steps to reproduce, and a sample file if you can
share one. Remove personal or confidential text from the sample first.

In scope, for the web app and for the command and library in `packages/aburidashi`:

- script or code execution from an opened file, and a file's contents leaving the device
- a bypass of the Content Security Policy of the web app
- a small file that makes a scan hang (for the command: past its time limit), or that crashes the calling process
- text from a file or a file name that acts on a terminal, a CI log or an exported report (output injection)
- a scan that is reported as complete although a part of the file was not checked, unless the documented limits say so

The latest version on `main` and the live site are covered. The package is not on npm yet.

A hidden-text technique that Aburidashi misses is a detection gap, not a vulnerability. Please open a normal issue.

## 脆弱性の報告

公開の Issue には書かず、GitHub の **Security** タブにある **Report a vulnerability** から非公開で知らせてください。
ブラウザの版（コマンドとライブラリの場合は Node.js とパッケージの版）、再現の手順、共有できる見本のファイルを添えて
ください。個人情報や秘密の文章は、先に取り除いてください。

対象は、Web アプリと、`packages/aburidashi` のコマンドとライブラリです。

- 開いたファイルからのスクリプトやコードの実行と、ファイルの内容の端末外への流出
- Web アプリの Content Security Policy の回避
- 小さいのに検査が終わらなくなるファイル（コマンドでは、制限時間を過ぎても終わらないもの）と、呼び出し元のプロセスを落とすファイル
- ファイルの文字やファイル名が、端末・CI のログ・書き出したレポートに作用すること（出力への注入）
- 調べていない部分があるのに「すべて検査した」と報告すること。文書に書いた限界は除きます

`main` の最新版と公開中のサイトが対象です。パッケージは npm にまだ公開していません。

隠し文字の見逃しは、脆弱性ではなく検出の不足として、通常の Issue で受け付けます。
