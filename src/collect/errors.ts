import type { CosenseApiError } from "@cosense-toolbox/api/effect"
import { Data } from "effect"

export class AuthError extends Data.TaggedError("AuthError")<{ readonly status: number }> {}

export class RateLimitError extends Data.TaggedError("RateLimitError")<{ readonly status: 429 }> {}

export class ServerError extends Data.TaggedError("ServerError")<{ readonly status: number }> {}

export class NetworkError extends Data.TaggedError("NetworkError")<{ readonly cause: unknown }> {}

export class ParseError extends Data.TaggedError("ParseError")<{ readonly what: string; readonly cause?: unknown }> {}

export class UnexpectedResponseError extends Data.TaggedError("UnexpectedResponseError")<{
  readonly status: number
  readonly code: string | undefined
}> {}

export class CacheWriteError extends Data.TaggedError("CacheWriteError")<{ readonly cause: unknown }> {}

export type FetchError = AuthError | RateLimitError | ServerError | NetworkError | ParseError | UnexpectedResponseError

export const fromStatus = (status: number): FetchError =>
  status === 401 || status === 403
    ? new AuthError({ status })
    : status === 429
      ? new RateLimitError({ status: 429 })
      : status >= 500
        ? new ServerError({ status })
        : new UnexpectedResponseError({ status, code: undefined })

export const fromApiError = (error: CosenseApiError): FetchError => {
  switch (error.kind) {
    case "unauthorized":
    case "forbidden":
      return new AuthError({ status: error.status })
    case "rateLimited":
      return new RateLimitError({ status: 429 })
    case "serverError":
      return new ServerError({ status: error.status })
    case "network":
      return new NetworkError({ cause: error })
    case "decode":
      return new ParseError({ what: "Cosense の応答", cause: error })
    default:
      return new UnexpectedResponseError({ status: error.status, code: error.code })
  }
}
