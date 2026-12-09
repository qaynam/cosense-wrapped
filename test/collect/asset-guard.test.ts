import { HttpClientError, type HttpClientShape } from "@cosense-toolbox/api/effect"
import { Effect, Exit } from "effect"
import { describe, expect, it } from "vitest"

import { assetRefusal, guardAssets, isPublicAddress } from "../../src/collect/asset-guard.js"

const resolvesTo =
  (...addresses: string[]) =>
  async () =>
    addresses

const recording = (response: () => Response) => {
  const sent: string[] = []
  const client: HttpClientShape = {
    fetch: (input) => {
      sent.push(input)
      return Effect.succeed(response())
    },
  }
  return { sent, client }
}

const readAll = (client: HttpClientShape, url: string) =>
  Effect.runPromiseExit(
    client.fetch(url, {}).pipe(
      Effect.flatMap((response) =>
        Effect.tryPromise({ try: () => response.arrayBuffer(), catch: (cause) => new HttpClientError({ cause }) }),
      ),
    ),
  )

describe("isPublicAddress", () => {
  it("この端末・同じネットワーク・特別な用途のアドレスは外のアドレスと見なさない", () => {
    const inside = [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "::",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
    ]
    for (const address of inside) expect(isPublicAddress(address), address).toBe(false)
  })

  it("IPv4 を中に持つ IPv6 は、中の IPv4 がこの端末や同じネットワークなら断る", () => {
    const inside = [
      // IPv4 互換アドレス (::/96) は、中の IPv4 によらず断る
      "::127.0.0.1",
      "::7f00:1",
      "::93.184.216.34",
      // NAT64 (64:ff9b::/96)
      "64:ff9b::127.0.0.1",
      "64:ff9b::a00:1",
      "64:ff9b::c0a8:101",
      "64:ff9b::a9fe:a9fe",
      // 6to4 (2002::/16)
      "2002:7f00:1::",
      "2002:c0a8:101::1",
      "2002:a00:1:1::1",
    ]
    for (const address of inside) expect(isPublicAddress(address), address).toBe(false)
  })

  it("NAT64 と 6to4 で、中の IPv4 が外のアドレスなら通す (IPv6 だけのネットワークでも画像を読めるように)", () => {
    expect(isPublicAddress("64:ff9b::5db8:d822")).toBe(true)
    expect(isPublicAddress("64:ff9b::93.184.216.34")).toBe(true)
    expect(isPublicAddress("2002:5db8:d822::1")).toBe(true)
  })

  it("外のアドレスはそのまま通す", () => {
    expect(isPublicAddress("93.184.216.34")).toBe(true)
    expect(isPublicAddress("2606:2800:220:1::1")).toBe(true)
  })
})

describe("assetRefusal", () => {
  it("https で、外のアドレスに引ける URL だけを通す", async () => {
    expect(await assetRefusal("https://img.example/a.png", resolvesTo("93.184.216.34"))).toBeNull()
  })

  it("https でない URL は読みにいかない", async () => {
    expect(await assetRefusal("http://img.example/a.png", resolvesTo("93.184.216.34"))).not.toBeNull()
    expect(await assetRefusal("file:///etc/passwd", resolvesTo("93.184.216.34"))).not.toBeNull()
  })

  it("この端末や同じネットワークの中を指す URL は、名前で書かれていても読みにいかない", async () => {
    expect(await assetRefusal("https://127.0.0.1/a.png")).not.toBeNull()
    expect(await assetRefusal("https://[::1]/a.png")).not.toBeNull()
    expect(await assetRefusal("https://[::127.0.0.1]/a.png")).not.toBeNull()
    expect(await assetRefusal("https://[64:ff9b::127.0.0.1]/a.png")).not.toBeNull()
    expect(await assetRefusal("https://[2002:7f00:1::1]/a.png")).not.toBeNull()
    expect(await assetRefusal("https://nat64.example/a.png", resolvesTo("64:ff9b::a00:1"))).not.toBeNull()
    expect(await assetRefusal("https://router.example/a.png", resolvesTo("192.168.0.1"))).not.toBeNull()
    expect(await assetRefusal("https://mixed.example/a.png", resolvesTo("93.184.216.34", "10.0.0.1"))).not.toBeNull()
    expect(await assetRefusal("https://nowhere.example/a.png", resolvesTo())).not.toBeNull()
  })
})

describe("guardAssets", () => {
  it("断った URL には要求を送らない", async () => {
    const { sent, client } = recording(() => new Response("x"))
    const guarded = guardAssets(client, 10, resolvesTo("10.0.0.1"))
    expect(Exit.isFailure(await readAll(guarded, "https://inside.example/a.png"))).toBe(true)
    expect(sent).toEqual([])
  })

  it("大きさが決めた上限を越えると、読むのをやめて失敗にする", async () => {
    const declared = recording(() => new Response("x".repeat(20), { headers: { "content-length": "20" } }))
    expect(Exit.isFailure(await readAll(guardAssets(declared.client, 10, resolvesTo("93.184.216.34")), "https://a.example/a"))).toBe(true)

    // content-length が無い (または小さく偽った) 応答も、読みながら数えて止める。
    const streamed = recording(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              for (let i = 0; i < 4; i++) controller.enqueue(new Uint8Array(4))
              controller.close()
            },
          }),
        ),
    )
    expect(Exit.isFailure(await readAll(guardAssets(streamed.client, 10, resolvesTo("93.184.216.34")), "https://a.example/a"))).toBe(true)
  })

  it("上限までの応答は、中身と status をそのまま渡す", async () => {
    const { client } = recording(() => new Response("12345", { status: 200, headers: { "content-type": "image/png" } }))
    const exit = await readAll(guardAssets(client, 10, resolvesTo("93.184.216.34")), "https://a.example/a")
    expect(Exit.isSuccess(exit) && new TextDecoder().decode(exit.value)).toBe("12345")
  })
})
