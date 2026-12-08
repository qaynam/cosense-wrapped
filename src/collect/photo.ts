import { type CosenseApi, HttpClient } from "@cosense-toolbox/api/effect"
import { Effect } from "effect"

import { guardAssets, type ResolveHost } from "./asset-guard.js"

// SVG は受け取らない。中にスクリプトや外部への参照を持てるので、ページに埋めるには確かめることが多すぎる。
const PHOTO_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"])

export const PHOTO_MAX_BYTES = 2 * 1024 * 1024

export const photoDataUrl = (contentType: string, data: Uint8Array): string | null => {
  const type = contentType.split(";")[0]!.trim().toLowerCase()
  if (!PHOTO_TYPES.has(type) || data.byteLength === 0 || data.byteLength > PHOTO_MAX_BYTES) return null
  return `data:${type};base64,${Buffer.from(data).toString("base64")}`
}

// fetch で直接取らずに toolbox の fetchAsset を使うのは、Cosense にアップロードした画像のとき
// PAT が要り、しかもリダイレクト先には PAT を送ってはいけないため (fetchAsset がそれを守る)。
// 行き先と大きさは guardAssets で確かめる (https だけ、この端末と同じネットワークの中は読まない、2 MB まで)。
// 取れなくても失敗にしないのは、写真が無くても頭文字の丸で描けるため。
export const fetchPhoto = (
  api: Pick<CosenseApi, "fetchAsset">,
  url: string | undefined,
  resolve?: ResolveHost,
): Effect.Effect<string | null, never, HttpClient> =>
  url === undefined || url === ""
    ? Effect.succeed(null)
    : api.fetchAsset(url).pipe(
        Effect.map((asset) => photoDataUrl(asset.contentType, asset.data)),
        Effect.updateService(HttpClient, (client) => guardAssets(client, PHOTO_MAX_BYTES, resolve)),
        Effect.orElseSucceed(() => null),
      )
