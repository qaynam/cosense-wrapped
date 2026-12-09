import { Context, Effect, Layer, Ref, Schedule } from "effect"

import { type CollectEvent, Progress } from "../../collect/progress.js"
import type { WrappedData } from "../../model/wrapped.js"
import { detectTraits, paintFor, type TerminalTraits } from "./style.js"
import {
  announce,
  initialView,
  introLines,
  liveLines,
  reduce,
  savedLines,
  servingLines,
  summaryLines,
  type ViewState,
  writtenLines,
} from "./view.js"

export interface TerminalShape {
  readonly traits: TerminalTraits
  readonly intro: (year: number, demo: boolean) => Effect.Effect<void>
  readonly counted: (data: WrappedData) => Effect.Effect<void>
  readonly written: (dir: string) => Effect.Effect<void>
  readonly saved: (file: string) => Effect.Effect<void>
  readonly serving: (url: string) => Effect.Effect<void>
  readonly notice: (message: string) => Effect.Effect<void>
  readonly failed: (message: string) => Effect.Effect<void>
}

export class Terminal extends Context.Tag("cosense-wrapped/Terminal")<Terminal, TerminalShape>() {}

const HIDE_CURSOR = "\x1b[?25l"
const SHOW_CURSOR = "\x1b[?25h"

export const TerminalLive = (
  stream: NodeJS.WriteStream = process.stderr,
  env: NodeJS.ProcessEnv = process.env,
): Layer.Layer<Terminal | Progress> =>
  Layer.scopedContext(
    Effect.gen(function* () {
      const traits = detectTraits(stream, env)
      const paint = paintFor(traits)
      const view = yield* Ref.make<ViewState>(initialView)
      const frame = yield* Ref.make(0)
      const drawn = yield* Ref.make(0)
      const write = (text: string): Effect.Effect<void> =>
        Effect.sync(() => {
          stream.write(text)
        })
      // 描き直しと、残す行の書き出しを同時にしない。間に割り込まれると、描き直しが残す行を消してしまう。
      const screen = yield* Effect.makeSemaphore(1)

      const erase = Effect.flatMap(Ref.getAndSet(drawn, 0), (lines) =>
        lines > 0 ? write(`\x1b[${lines}F\x1b[0J`) : Effect.void,
      )
      const repaint = Effect.gen(function* () {
        const lines = liveLines(yield* Ref.get(view), yield* Ref.get(frame), paint, traits)
        yield* erase
        if (lines.length > 0) yield* write(`${lines.join("\n")}\n`)
        yield* Ref.set(drawn, lines.length)
      })
      const print = (lines: readonly string[]) =>
        lines.length === 0
          ? Effect.void
          : screen.withPermits(1)(
              traits.canRedraw
                ? Effect.zipRight(erase, Effect.zipRight(write(`${lines.join("\n")}\n`), repaint))
                : write(`${lines.join("\n")}\n`),
            )

      if (traits.canRedraw) {
        yield* write(HIDE_CURSOR)
        // Ctrl+C で止めたときも、隠したカーソルを戻す。戻さないと、その端末でカーソルが見えないままになる。
        const restore = () => stream.write(SHOW_CURSOR)
        process.once("exit", restore)
        yield* Effect.addFinalizer(() => screen.withPermits(1)(Effect.zipRight(erase, write(SHOW_CURSOR))))
        yield* Effect.forkScoped(
          Effect.repeat(
            Effect.zipRight(Ref.update(frame, (value) => value + 1), screen.withPermits(1)(repaint)),
            Schedule.spaced("90 millis"),
          ),
        )
      }

      const emit = (event: CollectEvent) =>
        Effect.gen(function* () {
          const [before, after] = yield* Ref.modify(view, (state) => {
            const next = reduce(state, event)
            return [[state, next] as const, next]
          })
          yield* print(announce(before, event, after, paint, traits))
        })

      const terminal: TerminalShape = {
        traits,
        intro: (year, demo) => print(introLines(year, demo, paint, traits)),
        counted: (data) => Effect.flatMap(Ref.get(view), (state) => print(summaryLines(data, state, paint, traits))),
        written: (dir) => print(writtenLines(dir, paint, traits)),
        saved: (file) => print(savedLines(file, paint, traits)),
        serving: (url) => print(servingLines(url, paint, traits)),
        notice: (message) => print([`${traits.canRedraw ? "  " : ""}${paint.warn("!")} ${message}`]),
        failed: (message) => print([`${traits.canRedraw ? "  " : ""}${paint.warn("✗")} ${message}`]),
      }
      return Context.make(Terminal, terminal).pipe(Context.add(Progress, { emit }))
    }),
  )
