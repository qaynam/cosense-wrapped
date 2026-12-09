import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

import { Context, Effect, Layer, Option, Schema } from "effect"

import { CacheWriteError } from "./errors.js"

// リポジトリの中に置かないのは、集めたものが公開するリポジトリに紛れ込まないようにするため。
export const defaultCacheRoot = (env: NodeJS.ProcessEnv = process.env): string => {
  const xdg = env.XDG_CACHE_HOME
  return join(xdg !== undefined && xdg !== "" ? xdg : join(homedir(), ".cache"), "cosense-wrapped")
}

// プロジェクト名やページの id をそのままパスにすると、`..` や `/` で外へ出られる。
const segment = (part: string): string => encodeURIComponent(part).replace(/^\./, "%2E")

export const cachePath = (root: string, key: readonly string[]): string => join(root, ...key.map(segment))

const Stamped = <A, I, R>(value: Schema.Schema<A, I, R>) => Schema.Struct({ savedAt: Schema.Number, value })

export interface CacheShape {
  readonly root: string
  // 読めない・形が合わない・古いキャッシュを失敗にしないのは、取り直せば済むため。
  readonly read: <A, I>(
    key: readonly string[],
    schema: Schema.Schema<A, I>,
    maxAgeMs?: number,
  ) => Effect.Effect<Option.Option<A>>
  readonly write: <A, I>(key: readonly string[], schema: Schema.Schema<A, I>, value: A) => Effect.Effect<void, CacheWriteError>
  readonly remove: (key: readonly string[]) => Effect.Effect<void, CacheWriteError>
}

export class Cache extends Context.Tag("cosense-wrapped/Cache")<Cache, CacheShape>() {}

export const FileCache = (root: string): Layer.Layer<Cache> =>
  Layer.succeed(Cache, {
    root,
    read: (key, schema, maxAgeMs = Number.POSITIVE_INFINITY) =>
      Effect.gen(function* () {
        const text = yield* Effect.option(
          Effect.tryPromise(() => readFile(`${cachePath(root, key)}.json`, "utf8")),
        )
        if (Option.isNone(text)) return Option.none()
        const stamped = yield* Effect.option(Schema.decodeUnknown(Schema.parseJson(Stamped(schema)))(text.value))
        if (Option.isNone(stamped)) return Option.none()
        return Date.now() - stamped.value.savedAt <= maxAgeMs ? Option.some(stamped.value.value) : Option.none()
      }),
    write: (key, schema, value) =>
      Effect.gen(function* () {
        const file = `${cachePath(root, key)}.json`
        const encoded = yield* Schema.encode(Stamped(schema))({ savedAt: Date.now(), value }).pipe(
          Effect.mapError((cause) => new CacheWriteError({ cause })),
        )
        // 書き先へ直接書かないのは、途中で止まったときに半分だけのファイルが残り、次に読めなくなるため。
        const temporary = `${file}.${process.pid}.tmp`
        yield* Effect.tryPromise({
          try: async () => {
            await mkdir(dirname(file), { recursive: true, mode: 0o700 })
            await writeFile(temporary, JSON.stringify(encoded), { mode: 0o600 })
            await rename(temporary, file)
          },
          catch: (cause) => new CacheWriteError({ cause }),
        })
      }),
    remove: (key) =>
      Effect.tryPromise({
        try: () => rm(cachePath(root, key), { recursive: true, force: true }),
        catch: (cause) => new CacheWriteError({ cause }),
      }),
  })
