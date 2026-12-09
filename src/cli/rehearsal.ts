import { Effect } from "effect"

import { CollectEvent, emit, type ExtraStep, Progress } from "../collect/progress.js"
import type { WrappedInput } from "../model/source.js"

// --demo でも、本物と同じ進み具合の表示を見せる。README とスクリーンショットに使う表示を、実データで
// 撮らずに済ませるため。描き直せない出力 (パイプや CI) では待たずに流す。
export const rehearseCollect = (input: WrappedInput, paced: boolean): Effect.Effect<void, never, Progress> =>
  Effect.gen(function* () {
    const pause = (ms: number) => (paced ? Effect.sleep(ms) : Effect.void)
    yield* emit(CollectEvent.Greeted({ displayName: input.me.displayName, projects: input.projects.length }))
    yield* pause(500)
    yield* Effect.forEach(
      input.projects,
      (name, index) =>
        Effect.gen(function* () {
          const pages = input.pages.filter((page) => page.project === name).length
          const listTotal = 700 + ((index * 977) % 2400)
          yield* emit(CollectEvent.ProjectStarted({ index, name }))
          for (const listed of [1000, 2000, listTotal].filter((value) => value <= listTotal)) {
            yield* pause(260 + index * 40)
            yield* emit(CollectEvent.ListRead({ index, listed, total: listTotal }))
          }
          for (let done = 1; done <= pages; done += Math.max(1, Math.round(pages / 8))) {
            yield* pause(70)
            yield* emit(CollectEvent.PagesRead({ index, done, total: pages }))
          }
          yield* emit(CollectEvent.ProjectFinished({ index, pages }))
        }),
      { concurrency: 3 },
    )
    const steps: readonly (readonly [ExtraStep, number])[] = [
      ["links", 8],
      ["userPages", input.projects.length],
      ["names", 4],
      ["photo", 1 + Object.keys(input.iconImages).length],
    ]
    for (const [step, total] of steps) {
      yield* emit(CollectEvent.StepStarted({ step, total }))
      for (let done = 1; done <= total; done++) {
        yield* pause(90)
        yield* emit(CollectEvent.StepAdvanced({ step, done }))
      }
      yield* emit(CollectEvent.StepFinished({ step }))
    }
  })
