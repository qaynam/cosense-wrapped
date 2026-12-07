// `pnpm install` と、`npx github:…` で入れたときに npm が走らせる。
// git の作業コピーなら commit 前の確認を有効にし、ページと CLI をビルドする。
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"

const run = (command, args) => execFileSync(command, args, { stdio: "inherit" })

if (existsSync(".git") && existsSync(".githooks/pre-commit") && process.env.CI === undefined) {
  try {
    execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" })
  } catch {
    // git が無い環境では入れない
  }
}

if (process.env.COSENSE_WRAPPED_SKIP_BUILD !== "1") {
  run("npx", ["--no-install", "tsdown"])
  run("npx", ["--no-install", "astro", "build"])
}
