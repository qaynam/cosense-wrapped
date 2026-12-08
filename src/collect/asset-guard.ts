import { lookup } from "node:dns/promises"
import { BlockList, isIP } from "node:net"

import { HttpClientError, type HttpClientShape } from "@cosense-toolbox/api/effect"
import { Effect } from "effect"

// 画像を読みにいかないアドレス。ほかの人のアイコンは、その人が決めた行き先へリダイレクトするので、
// この端末 (loopback) や同じネットワークの中のアドレスへ、利用者のマシンから要求を送らせないため。
const PRIVATE = new BlockList()
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  PRIVATE.addSubnet(network, prefix, "ipv4")
}
for (const [network, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  PRIVATE.addSubnet(network, prefix, "ipv6")
}
// ::ffff:127.0.0.1 のような IPv4 を包んだ IPv6 は、BlockList が IPv4 の範囲で確かめるので、別に足さない。

export const isPublicAddress = (address: string): boolean => {
  const family = isIP(address)
  if (family === 0) return false
  return !PRIVATE.check(address, family === 4 ? "ipv4" : "ipv6")
}

export type ResolveHost = (host: string) => Promise<readonly string[]>

const resolveHost: ResolveHost = async (host) => (await lookup(host, { all: true, verbatim: true })).map((entry) => entry.address)

// 読みにいってよければ null、だめなら理由を返す。
// 確かめたあと fetch がもう一度名前を引くので、そのあいだに向け直されると防げない。そこまで防がないのは、
// 画像として読めた応答しかページに入れず、応答の中身が利用者の外へ出ることはないため。
export const assetRefusal = async (input: string, resolve: ResolveHost = resolveHost): Promise<string | null> => {
  let url: URL
  try {
    url = new URL(input)
  } catch {
    return "URL として読めない"
  }
  if (url.protocol !== "https:") return "https でない"
  const host = url.hostname.replace(/^\[|\]$/g, "")
  const addresses = isIP(host) === 0 ? await resolve(host).catch(() => []) : [host]
  if (addresses.length === 0) return "名前を引けない"
  return addresses.every(isPublicAddress) ? null : "この端末か、同じネットワークの中のアドレス"
}

// 応答の中身は読みながら数え、maxBytes を越えたところで読むのをやめる。全部読んでから大きさを確かめると、
// 大きな応答をいったんメモリに置くことになるため。
const capped = (response: Response, maxBytes: number): Response => {
  const declared = Number(response.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > maxBytes) {
    void response.body?.cancel().catch(() => undefined)
    throw new Error(`応答が ${maxBytes} バイトより大きい`)
  }
  // 中身を持てない応答 (204・304 など) は、作り直すと例外になるので、そのまま返す。
  if (response.body === null || [101, 204, 205, 304].includes(response.status)) return response
  let seen = 0
  const counted = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform: (chunk, controller) => {
        seen += chunk.byteLength
        if (seen > maxBytes) controller.error(new Error(`応答が ${maxBytes} バイトより大きい`))
        else controller.enqueue(chunk)
      },
    }),
  )
  return new Response(counted, { status: response.status, statusText: response.statusText, headers: response.headers })
}

// 画像を読む HttpClient を包み、リダイレクトの行き先も含めて、どの要求も確かめてから送る。
// toolbox の fetchAsset はリダイレクトを 1 回ずつ HttpClient に送り直すので、包めば行き先をすべて確かめられる。
export const guardAssets = (inner: HttpClientShape, maxBytes: number, resolve?: ResolveHost): HttpClientShape => ({
  fetch: (input, init) =>
    Effect.gen(function* () {
      const refused = yield* Effect.promise(() => assetRefusal(input, resolve))
      if (refused !== null) return yield* Effect.fail(new HttpClientError({ cause: new Error(refused) }))
      const response = yield* inner.fetch(input, init)
      return yield* Effect.try({ try: () => capped(response, maxBytes), catch: (cause) => new HttpClientError({ cause }) })
    }),
})
