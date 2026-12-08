// `pnpm install` のときに走る。git の作業コピーなら、commit 前の確認 (.githooks) を有効にする。
// ビルドはここでせず、prepack (npm pack と npm publish の前) と pnpm build でする。
// npm は git から入れるときに prepare を走らせるので、ここでビルドすると、入れる人のマシンで開発用の依存を入れることになる。
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"

if (existsSync(".git") && existsSync(".githooks/pre-commit") && process.env.CI === undefined) {
  try {
    execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" })
  } catch {
    // git が無い環境でも install を止めない。
  }
}
