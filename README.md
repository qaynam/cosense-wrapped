# cosense-wrapped

1 年間の Cosense の書き込みを振り返るページを作る CLI。
入っているプロジェクトをすべて読み、自分が書いた行を数えて、スクロールで 1 枚ずつ進むページにする。
ページは手元 (127.0.0.1) で配り、ブラウザで開く。

```sh
npx github:qaynam/cosense-wrapped 2026 <pat>
```

## 使い方

```sh
# GitHub から (npm にはまだ出していない)
npx github:qaynam/cosense-wrapped <year> <pat>

# 手元の作業コピーから
pnpm install          # CLI とページのビルドまで走る
npx . <year> <pat>
bun run start <year> <pat>
node dist/cli.mjs <year> <pat>

# 作り物のデータで画面だけ見る (トークン不要、通信しない)
npx github:qaynam/cosense-wrapped --demo
```

`<year>` を省くと今年。
読み終わると `http://127.0.0.1:4519/` を開く。
止めるには Ctrl+C。

Node.js 22.12 以上が要る。

### トークン (`<pat>`)

`<pat>` は Cosense の **Personal Access Token**。
<https://scrapbox.io/settings/personal-access-tokens> で発行する。
ログインしている本人として、入っているすべてのプロジェクトを読める。

渡し方は 3 つ。上から順に使う。

1. 2 つめの引数
2. 環境変数 `COSENSE_PAT`
3. どちらも無ければ、端末で入力する (入力は表示しない)

引数で渡すとシェルの履歴に残るので、気になるなら 2 か 3 にする。

```sh
COSENSE_PAT=... npx github:qaynam/cosense-wrapped 2026
```

Service Account のキー (`cs_…`) はプロジェクトごとで、Business プランにしか無いので使わない。
ログインの cookie (`connect.sid`) も使わない。

トークンはファイルにもログにも残さない。
要求のヘッダ `x-personal-access-token` にだけ載せる。

### options

| option | 意味 |
| --- | --- |
| `--demo` | 作り物のデータで画面を出す (トークン不要、通信しない) |
| `--projects <a,b>` | 読むプロジェクトを名前で絞る |
| `--interval <ms>` | Cosense への要求の間隔。既定 500、最小 200 |
| `--tz <zone>` | 月・曜日・時刻を数えるタイムゾーン。既定はこの端末のもの |
| `--refresh` | ページ一覧のキャッシュを使わずに読み直す |
| `--cache-dir <dir>` | キャッシュの置き場所 |
| `--out <dir>` | ページを書き出す場所。既定はキャッシュの中 |
| `--port <n>` | 配るポート。既定 4519。使われていたら空いている番号 |
| `--no-open` | ブラウザを開かない |
| `--no-serve` | 書き出すだけで、配らない |

## 出す数字

「書いた」は、**その年に自分が最後に書き換えた行**のこと。
Cosense は行ごとに、最後に書き換えた人 (`userId`) と日時 (`updated`) を持っているので、それを数える。

| 数字 | 取れるか | 出し方 |
| --- | --- | --- |
| 今年書いた文字数 | 取れる | 自分の行の文字数の合計。字下げは数えない |
| 今年いちばんリンクされた自分のページ | 代わりの数字 | 下の「取れない数字」を参照 |
| いちばん見たページ | 代わりの数字 | 下の「取れない数字」を参照 |
| 議論に加わったページと、その話題 | 取れる | ほかの人が作ったページで、自分の行があるもの。話題はそのページのリンクとタグ |
| 多く書いた月・曜日・日 | 取れる | 行の `updated` を、`--tz` のタイムゾーンで読む |
| 多く書いた話題 | 取れる | 自分の行のリンクとタグ |
| 作ったユーザースクリプト | 取れる | 自分の行がある `code:*.js` と `code:*.css` |
| 使っているユーザースクリプト | 一部 | 自分のユーザーページの `code:script.js` と `code:style.css` が読み込む `/api/code/…`。いま有効かは分からない |
| ほかに | 取れる | 書いたページ数と新しく作ったページ数、書いた日数と連続日数、時間帯、プロジェクトごとの量、同じページに書いた人、記法の内訳と字下げの深さ、最初・最後・いちばん長い一行 |

### 取れない数字と、その代わり

- **自分が何回見たか**は Cosense に残らない。
  ページ一覧の `accessed` も、自分が開いた時刻ではない。
  代わりに、その年に書いた自分のページの **閲覧数** (`views`。ページができてからの全員の合計) で並べた。
  自分のユーザーページは、中身ではなく自分を見に来られるページなので除いた (リンクの数でも同じ)。
- **リンクをいつ張ったか**は残らない。
  代わりに、自分のページのうちいまリンクの多い 8 ページについて関連ページを読み、**その年に書き換えられたページからのリンク**を数えた。
- **あとでほかの人が書き換えた行**は、その人の行になるので数えられない。
  消した行と、消したページも数えられない。
- 行を**最初に書いた日時**は API にはあるが、cosense-toolbox がまだ返さないので、最後に書き換えた日時で数えている。

ページの最後の「数字の出し方」(`/about/`) にも同じことを書いている。

## Cosense への負荷

- 要求は 1 本ずつ、0.5 秒以上空けて送る (`--interval`)。
  429 と 5xx は `Retry-After` に従って待ち、やり直す。
- ページ一覧は更新の新しい順に 1000 件ずつ読み、その年より古いページに着いたら止める。
- 全文を読むのは、その年に更新されていて、書いた人に自分がいるページだけ。
- 読んだものはキャッシュに置く。
  途中で止めても、もう一度動かせば続きから読む。
  ページは更新日時が変わっていなければ読み直さない。

## 置き場所とプライバシー

集めたもの・キャッシュ・書き出したページは、すべてリポジトリの外に置く。

- キャッシュ: `$XDG_CACHE_HOME/cosense-wrapped/`、無ければ `~/.cache/cosense-wrapped/`
- 書き出したページ: キャッシュの中の `<ユーザー ID>/<年>/site/`
- `--demo` のページ: キャッシュの中の `demo/<年>/site/`

ファイルは本人だけが読める権限 (0600、フォルダは 0700) で書く。
ページは 127.0.0.1 からだけ配り、集めたものをほかへ送ることはない。

書き出したページは `data.js` を読み込むので、`file://` では開けない。
CLI が配る URL で開く。

## 曲

まだ流さない。
流すなら、`site/public/` に曲を置き、`site/src/scripts/main.ts` の `MUSIC_SRC` にそのパスを書く。
右下に曲のボタンが出る。

## cosense-toolbox について

Cosense の API は [@cosense-toolbox/api](https://github.com/qaynam/cosense-toolbox)、行の記法は @cosense-toolbox/parser、ページの見た目は @cosense-toolbox/style、「数字の出し方」のページは @cosense-toolbox/astro で作っている。
いまは npm にある 0.1.0-beta.10 を使う。

ページ一覧だけは、toolbox を通さずに `/api/pages/:project` を直接読んでいる (`src/cosense.ts` の `fetchPageListChunk`)。
toolbox の `listPages` が、ページを書いた人 (`users`) を返さないため。
**toolbox が `users` を返すようになったら、`listPages` に置き換える。**

## 開発

```sh
pnpm install
pnpm dev          # 作り物のデータで、ページを開発する
pnpm test
pnpm typecheck
pnpm build        # dist/cli.mjs と dist/site/
pnpm demo         # ビルドしたものを --demo で動かす
```

ページは Astro で前もって静的にビルドしておき、CLI は集計した `data.js` をその横に書いて配る。

### 個人の情報を入れないための確認

このリポジトリには、作った人の名前・メール・Cosense のユーザー名・入っているプロジェクト名・ページの中身・トークンを入れない。
テストとスクリーンショットは `--demo` の作り物のデータだけで作る。

`scripts/check-forbidden.mjs` が、ファイルとコミットメッセージに禁止語とトークンらしい文字列が無いかを調べる。
禁止語の一覧はリポジトリに入れず、次から読む (1 行に 1 語)。

- 環境変数 `COSENSE_WRAPPED_FORBIDDEN`
- 環境変数 `COSENSE_WRAPPED_FORBIDDEN_FILE` が指すファイル。無ければ `~/.config/cosense-wrapped/forbidden.txt`

`pnpm install` で `.githooks/` が git のフックになり、commit のたびにこの確認と [gitleaks](https://github.com/gitleaks/gitleaks) (入っていれば) が走る。
CI では、リポジトリの secret `COSENSE_WRAPPED_FORBIDDEN` を禁止語の一覧として使い、gitleaks も走らせる。
