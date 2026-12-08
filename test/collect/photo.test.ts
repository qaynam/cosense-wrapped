import { CosenseApiError, createCosenseApi, HttpClient } from "@cosense-toolbox/api/effect"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"

import { fetchPhoto, PHOTO_MAX_BYTES, photoDataUrl } from "../../src/collect/photo.js"

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47])

describe("photoDataUrl", () => {
  it("PNG や JPEG は data: URL にして、ページと canvas にそのまま描けるようにする", () => {
    expect(photoDataUrl("image/png", PNG)).toBe("data:image/png;base64,iVBORw==")
    expect(photoDataUrl("image/jpeg; charset=binary", PNG)).toMatch(/^data:image\/jpeg;base64,/)
  })

  it("SVG・画像でないもの・空・大きすぎるものは受け取らない", () => {
    expect(photoDataUrl("image/svg+xml", PNG)).toBeNull()
    expect(photoDataUrl("text/html", PNG)).toBeNull()
    expect(photoDataUrl("image/png", new Uint8Array())).toBeNull()
    expect(photoDataUrl("image/png", new Uint8Array(PHOTO_MAX_BYTES + 1))).toBeNull()
  })
})

describe("fetchPhoto", () => {
  it("写真が無い・取れないときは null にして、頭文字の丸に戻せるようにする", async () => {
    const failing = { fetchAsset: () => Effect.fail(new CosenseApiError({ status: 404, message: "missing" })) }
    const run = (url: string | undefined) =>
      Effect.runPromise(
        fetchPhoto(failing as never, url).pipe(Effect.provideService(HttpClient, { fetch: () => Effect.die("unused") })),
      )
    expect(await run(undefined)).toBeNull()
    expect(await run("https://example.com/a.png")).toBeNull()
  })

  it("リダイレクトの行き先も確かめ、この端末へ向けられたら読みにいかずに null にする", async () => {
    const sent: string[] = []
    const client = {
      fetch: (input: string) => {
        sent.push(input)
        return Effect.succeed(
          input.startsWith("https://img.example/")
            ? new Response(null, { status: 302, headers: { location: "https://127.0.0.1:9/secret.png" } })
            : new Response(PNG, { headers: { "content-type": "image/png" } }),
        )
      },
    }
    const api = createCosenseApi({ origin: "https://scrapbox.io" })
    const photo = await Effect.runPromise(
      fetchPhoto(api, "https://img.example/a.png", async () => ["93.184.216.34"]).pipe(Effect.provideService(HttpClient, client)),
    )
    expect(photo).toBeNull()
    expect(sent).toEqual(["https://img.example/a.png"])
  })
})
