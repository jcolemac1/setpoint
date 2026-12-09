import type { DayDoc, Plan } from './types'
import { cardioFor, cardioMinutes, phaseFor, planDayFor } from './plan'
import { sumMacros } from './foods'
import { addDays, dayDiff } from './util'

/**
 * Daily wins: the few things a day on the plan asks for, each either done or not. A day "counts" once most of
 * them are done, and counted days make the streak. Everything here is worked out from the log itself, so a
 * streak can't be lost to a sync glitch, and filling in a forgotten day later repairs it.
 */
export type WinKey = 'train' | 'cardio' | 'calories' | 'food' | 'protein' | 'steps' | 'weigh'
export interface Win { key: WinKey; label: string; done: boolean; detail?: string }

const inPlan = (plan: Plan | null | undefined, day: string): plan is Plan => !!plan && day >= plan.start && day <= plan.end
const n = (x: number) => Math.round(x).toLocaleString('en-US')

/** What a day asks for. Plan items only apply inside the plan's dates; training or cardio done on a free day still counts. */
export function winsFor(day: string, d: DayDoc | undefined, plan: Plan | null | undefined): Win[] {
  const on = inPlan(plan, day)
  const out: Win[] = []
  const pd = on ? planDayFor(plan, day) : undefined
  const trained = !!d?.workouts.length
  if (pd || trained) out.push({ key: 'train', label: 'Trained', done: trained, detail: pd?.title })
  const rx = on ? cardioFor(plan, day) : undefined
  const mins = cardioMinutes(d?.cardio ?? [])
  if ((rx && rx.minutes > 0) || mins > 0) {
    const goal = rx && rx.minutes > 0 ? rx.minutes : 0
    out.push({ key: 'cardio', label: 'Cardio', done: mins >= goal - 0.5 && mins > 0, detail: goal ? Math.round(mins) + ' of ' + goal + ' min' : undefined })
  }
  const tg = on ? phaseFor(plan, day)?.targets : null
  const t = sumMacros(d?.meals ?? [])
  if (tg?.calories) out.push({ key: 'calories', label: 'Calories', done: t.calories >= tg.calories * 0.85 && t.calories <= tg.calories * 1.05, detail: n(t.calories) + ' of ' + n(tg.calories) })
  else out.push({ key: 'food', label: 'Food logged', done: !!d?.foodDone || (d?.meals.length ?? 0) >= 2 })
  if (tg?.protein) out.push({ key: 'protein', label: 'Protein', done: t.protein >= tg.protein * 0.95, detail: n(t.protein) + ' of ' + tg.protein + ' g' })
  if (on && plan.steps) out.push({ key: 'steps', label: 'Steps', done: (d?.steps ?? 0) >= plan.steps * 0.95, detail: n(d?.steps ?? 0) + ' of ' + n(plan.steps) })
  out.push({ key: 'weigh', label: 'Weighed in', done: d?.checkin?.weight != null })
  return out
}

/** Wins a day needs to count: three of five, two of three. */
export const needed = (ws: Win[]) => Math.ceil(ws.length * 0.6)
export const counts = (ws: Win[]) => ws.filter(w => w.done).length >= needed(ws)

export interface Streak {
  /** Counted days in the current run, today included once it counts. */
  current: number
  best: number
  todayCounts: boolean
  /** When the last missed day was within the past week: the day a miss is forgiven again. */
  graceBack?: string
}

const hasData = (d: DayDoc) => !!(d.meals.length || d.workouts.length || d.cardio.length || d.checkin?.weight != null || d.steps)

/**
 * The streak survives one missed day in any seven. Missing a single day doesn't undo a habit that's forming
 * (Lally et al., 2009), so one bad day shouldn't wipe weeks of work. A second miss within the week ends it.
 * Today is never a miss: it only adds to the streak once it counts.
 */
export function streakOf(days: Map<string, DayDoc>, plan: Plan | null | undefined, t: string): Streak {
  const first = [...days.values()].filter(hasData).map(d => d.day).filter(d => d <= t).sort()[0]
  if (!first) return { current: 0, best: 0, todayCounts: false }
  let run = 0, best = 0, lastMiss: string | undefined
  for (let d = first; d < t; d = addDays(d, 1)) {
    if (counts(winsFor(d, days.get(d), plan))) { run++; if (run > best) best = run; continue }
    if (lastMiss && dayDiff(d, lastMiss) < 7) run = 0
    lastMiss = d
  }
  const todayCounts = counts(winsFor(t, days.get(t), plan))
  const current = run + (todayCounts ? 1 : 0)
  return { current, best: Math.max(best, current), todayCounts, graceBack: lastMiss && run > 0 && dayDiff(t, lastMiss) < 7 ? addDays(lastMiss, 7) : undefined }
}

/** "Day 18 of 120" inside a plan's dates, else null. */
export function planDayNumber(plan: Plan | null | undefined, day: string) {
  if (!inPlan(plan, day)) return null
  return { n: dayDiff(day, plan.start) + 1, of: dayDiff(plan.end, plan.start) + 1 }
}
