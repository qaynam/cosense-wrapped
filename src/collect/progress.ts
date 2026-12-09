import { Context, Data, Effect, Layer } from "effect"

export type ExtraStep = "links" | "userPages" | "names" | "photo"

export type CollectEvent = Data.TaggedEnum<{
  Greeted: { readonly displayName: string; readonly projects: number }
  ProjectStarted: { readonly index: number; readonly name: string }
  ListRead: { readonly index: number; readonly listed: number; readonly total: number }
  // ページ一覧を上限まで読み、その先を読まずに止めた。listed は一覧で読んだページの数。
  ListCapped: { readonly index: number; readonly listed: number }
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
