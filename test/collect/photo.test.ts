import { CosenseApiError } from "@cosense-toolbox/api/effect"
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
    expect(await Effect.runPromise(fetchPhoto(failing as never, undefined) as Effect.Effect<string | null>)).toBeNull()
    expect(await Effect.runPromise(fetchPhoto(failing as never, "https://example.com/a.png") as Effect.Effect<string | null>)).toBeNull()
  })
})
