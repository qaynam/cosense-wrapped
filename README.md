![Cosense Wrapped](https://github.com/qaynam/cosense-wrapped/raw/main/.github/assets/hero.png)

1 年分の自分の Cosense を、まるごと振り返ろう。
参加しているプロジェクト全部を対象にした振り返りページが、手元で開く。

さっそく動かしてみよう。振り返れるのは今年と去年の分で、年を省けば今年の分になる。

```sh
npx cosense-wrapped <year> <pat>
```

動かすには Personal Access Token が要る。
https://scrapbox.io/settings/personal-access-tokens で作って、端末で聞かれたら入力するだけ（打った文字は画面に出ない）。
使い終わったら消しておくのがおすすめ。

終わると、今いるフォルダに `cosense-wrapped-<year>.html` も保存される。
ブラウザで開けば、あとからネット無しで同じ振り返りが見られるので、その年のうちに取っておこう。

トークン無しで試したり、ほかのオプションを見たりもできる。

```sh
npx cosense-wrapped --demo
npx cosense-wrapped --help
```

集めたデータは自分の端末から外へ出ない。
要るものは Node.js 22.12 以上、ライセンスは MIT。
