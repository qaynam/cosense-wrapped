// `pnpm install` のときに走る。git の作業コピーなら、commit 前の確認 (.githooks) を有効にする。
// ビルドはここでせず、prepack (npm pack と npm publish の前) と pnpm build でする。
// npm は git から入れるときに prepare を走らせるので、ここでビルドすると、入れる人のマシンで開発用の依存を入れることになる。
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"

// npm が git から入れるために、このパッケージを用意しているところか。npm (pacote) は、git から入れるとき
// 取ってきたフォルダで npm install を走らせ (_PACOTE_NO_PREPARE_ を付ける)、そのあと prepare を走らせる
// (npm_package_resolved を付ける)。どちらの段でも、ビルドしたものが無いまま入ってしまう。
const preparingGitDependency =
  process.env._PACOTE_NO_PREPARE_ !== undefined || process.env.npm_package_resolved !== undefined

if (preparingGitDependency && !existsSync("dist/cli.mjs")) {
  console.error(
    [
      "cosense-wrapped: このブランチにはビルドしたものが無いので、このままでは動きません。",
      "ビルドしたものを置いた dist ブランチから入れてください:",
      "",
      "  npx github:qaynam/cosense-wrapped#dist",
      "",
    ].join("\n"),
  )
  process.exit(1)
}

if (existsSync(".git") && existsSync(".githooks/pre-commit") && process.env.CI === undefined) {
  try {
    execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" })
  } catch {
    // git が無い環境でも install を止めない。
  }
}
