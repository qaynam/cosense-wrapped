// `pnpm install` のときに走る。git の作業コピーなら、commit 前の確認 (.githooks) を有効にする。
// ビルドはここでせず、prepack (npm pack と npm publish の前) と pnpm build でする。
// npm は git から入れるときに prepare を走らせるので、ここでビルドすると、入れる人のマシンで開発用の依存を入れることになる。
// npm の registry から入れるときは、prepare も prepack も走らない (入るのはビルドした dist/ だけ)。
import { execFileSync } from "node:child_process"
import { existsSync, writeFileSync } from "node:fs"

// npm が git から入れるために、このパッケージを用意しているところか。npm (pacote) は、git から入れるとき
// 取ってきたフォルダで npm install を走らせ (_PACOTE_NO_PREPARE_ を付ける)、そのあと prepare を走らせる
// (npm_package_resolved を付ける)。どちらの段でも、ビルドしたものが無いまま入ってしまう。
// npm pack も prepare を npm_package_resolved を付けて走らせるが、その前の prepack でビルドしているので止まらない。
const preparingGitDependency =
  process.env._PACOTE_NO_PREPARE_ !== undefined || process.env.npm_package_resolved !== undefined

if (preparingGitDependency && !existsSync("dist/cli.mjs")) {
  const message = [
    "cosense-wrapped: GitHub から入れたものにはビルドしたものが無いので、このままでは動きません。",
    "npm から入れてください:",
    "",
    "  npx cosense-wrapped",
    "",
  ].join("\n")
  console.error(message)
  // stderr だけにしないのは、npx が git から入れるときの script の出力を見せずに捨てるため (npm 11 で確かめた)。
  // 端末があれば、端末に直に書く。npm install -g では、stderr の分と合わせて 2 回出る。
  try {
    writeFileSync("/dev/tty", `\n${message}\n`)
  } catch {
    // 端末の無いところ (CI や Windows) では、stderr の分だけにする。
  }
  process.exit(1)
}

if (existsSync(".git") && existsSync(".githooks/pre-commit") && process.env.CI === undefined) {
  try {
    execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" })
  } catch {
    // git が無い環境でも install を止めない。
  }
}
