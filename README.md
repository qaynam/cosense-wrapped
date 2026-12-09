# cosense-wrapped

参加しているすべての Cosense のプロジェクトから 1 年分の自分の書き込みを読み、手元 (127.0.0.1) のサーバーで振り返りページを作ってブラウザで開く CLI です。

```console
npx cosense-wrapped 2026
```

年を省くと今年が対象になります。

Cosense の Personal Access Token を使います。あらかじめ https://scrapbox.io/settings/personal-access-tokens で作成し、動かしたときに端末で聞かれたら入力してください（入力は画面に出ません）。使い終わったら、同じページでトークンを消してください。

- `npx cosense-wrapped --demo` で、作り物のデータで試せます（トークンは要らず、Cosense にもつながりません）。
- ほかのオプションは `npx cosense-wrapped --help` で見られます。
- 集めたデータはこの端末のキャッシュフォルダにだけ置き、ほかへは送りません。
- 要るもの: Node.js 22.12 以上
- ライセンス: MIT
