import { Config, Effect, Option, Redacted } from "effect"

import { ConfigError } from "./options.js"

const promptHidden = (prompt: string): Effect.Effect<Option.Option<string>> =>
  Effect.async<Option.Option<string>>((resume) => {
    const input = process.stdin
    // 端末でないとき (パイプや CI) に聞かないのは、答えが来ずに止まったままになるため。
    if (!input.isTTY || !process.stderr.isTTY) return resume(Effect.succeed(Option.none()))
    process.stderr.write(prompt)
    let value = ""
    input.setRawMode(true)
    input.resume()
    input.setEncoding("utf8")
    const finish = (result: Option.Option<string>): void => {
      input.setRawMode(false)
      input.pause()
      input.off("data", onData)
      process.stderr.write("\n")
      resume(Effect.succeed(result))
    }
    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") return finish(Option.some(value))
        if (char === "\u0003") {
          finish(Option.none())
          process.exit(130)
        }
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1)
        else if (char >= " ") value += char
      }
    }
    input.on("data", onData)
    return Effect.sync(() => {
      input.setRawMode(false)
      input.pause()
      input.off("data", onData)
    })
  })

// Redacted で持つのは、エラーやログに混ざっても中身が出ないようにするため。
export const resolvePat = (
  fromArgument: Redacted.Redacted<string> | null,
  origin: string,
): Effect.Effect<Redacted.Redacted<string>, ConfigError> =>
  Effect.gen(function* () {
    if (fromArgument !== null && Redacted.value(fromArgument) !== "") return fromArgument
    const fromEnv = yield* Config.option(Config.redacted("COSENSE_PAT")).pipe(
      Effect.orElseSucceed(() => Option.none<Redacted.Redacted<string>>()),
    )
    if (Option.isSome(fromEnv) && Redacted.value(fromEnv.value).trim() !== "") {
      return Redacted.make(Redacted.value(fromEnv.value).trim())
    }
    const typed = yield* promptHidden("Personal Access Token: ")
    if (Option.isSome(typed) && typed.value.trim() !== "") return Redacted.make(typed.value.trim())
    return yield* Effect.fail(
      new ConfigError({
        message:
          "Personal Access Token を渡してください (引数、環境変数 COSENSE_PAT、または端末での入力)。\n" +
          `発行: ${origin}/settings/personal-access-tokens`,
      }),
    )
  })
