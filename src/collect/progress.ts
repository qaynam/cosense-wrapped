import { Context, Data, Effect, Layer } from "effect"

export type ExtraStep = "links" | "userPages" | "names" | "photo"

export type CollectEvent = Data.TaggedEnum<{
  Greeted: { readonly displayName: string; readonly projects: number }
  ProjectStarted: { readonly index: number; readonly name: string }
  ListRead: { readonly index: number; readonly listed: number; readonly total: number }
  // 全ページが上限より多いので、その年から今日までに更新されたページを数えている。
  ListCounting: { readonly index: number }
  // 数えたページ (yearPages) が上限 (limit) より多かったので、一覧を読み進めずに飛ばした。
  ListSkipped: { readonly index: number; readonly yearPages: number; readonly limit: number }
  PagesRead: { readonly index: number; readonly done: number; readonly total: number }
  ProjectFinished: { readonly index: number; readonly pages: number }
  ProjectSkipped: { readonly index: number; readonly reason: string }
  PageSkipped: { readonly index: number }
  StepStarted: { readonly step: ExtraStep; readonly total: number }
  StepAdvanced: { readonly step: ExtraStep; readonly done: number }
  StepFinished: { readonly step: ExtraStep }
  BackedOff: { readonly status: number; readonly waitMs: number; readonly narrowedTo: number | null }
}>

export const CollectEvent = Data.taggedEnum<CollectEvent>()

export class Progress extends Context.Tag("cosense-wrapped/Progress")<
  Progress,
  { readonly emit: (event: CollectEvent) => Effect.Effect<void> }
>() {}

export const SilentProgress = Layer.succeed(Progress, { emit: () => Effect.void })

export const emit = (event: CollectEvent): Effect.Effect<void, never, Progress> =>
  Effect.flatMap(Progress, (progress) => progress.emit(event))
