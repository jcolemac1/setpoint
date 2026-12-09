import type { DayDoc, Plan, Profile } from './types'
import { cardioFor, cardioMinutes, phaseFor, planDayFor } from './plan'
import { sumMacros } from './foods'
import { addDays, dayDiff } from './util'

/**
 * Daily wins: the few things a day on the plan asks for, each either done or not. A day "counts" once most of
 * them are done, and counted days make the streak. Everything here is worked out from the log itself, so a
 * streak can't be lost to a sync glitch, and filling in a forgotten day later repairs it.
 */
export type WinKey = 'train' | 'cardio' | 'calories' | 'food' | 'protein' | 'steps' | 'water' | 'weigh'
/** Settings that add wins of their own. */
export interface WinOpts { water?: Profile['water'] }
export interface Win { key: WinKey; label: string; done: boolean; detail?: string }

const inPlan = (plan: Plan | null | undefined, day: string): plan is Plan => !!plan && day >= plan.start && day <= plan.end
const n = (x: number) => Math.round(x).toLocaleString('en-US')
export const liters = (ml: number) => String(Math.round(ml / 50) / 20)

/** What a day asks for. Plan items only apply inside the plan's dates; training or cardio done on a free day still counts. */
export function winsFor(day: string, d: DayDoc | undefined, plan: Plan | null | undefined, opts: WinOpts = {}): Win[] {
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
  // Water only counts from the day it was set up, so turning it on never rewrites past days.
  const wt = opts.water
  if (wt && wt.win !== false && day >= wt.since) out.push({ key: 'water', label: 'Water', done: (d?.water ?? 0) >= wt.target * 0.95, detail: liters(d?.water ?? 0) + ' of ' + liters(wt.target) + ' L' })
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
export function streakOf(days: Map<string, DayDoc>, plan: Plan | null | undefined, t: string, opts: WinOpts = {}): Streak {
  const first = [...days.values()].filter(hasData).map(d => d.day).filter(d => d <= t).sort()[0]
  if (!first) return { current: 0, best: 0, todayCounts: false }
  let run = 0, best = 0, lastMiss: string | undefined
  for (let d = first; d < t; d = addDays(d, 1)) {
    if (counts(winsFor(d, days.get(d), plan, opts))) { run++; if (run > best) best = run; continue }
    if (lastMiss && dayDiff(d, lastMiss) < 7) run = 0
    lastMiss = d
  }
  const todayCounts = counts(winsFor(t, days.get(t), plan, opts))
  const current = run + (todayCounts ? 1 : 0)
  return { current, best: Math.max(best, current), todayCounts, graceBack: lastMiss && run > 0 && dayDiff(t, lastMiss) < 7 ? addDays(lastMiss, 7) : undefined }
}

/** "Day 18 of 120" inside a plan's dates, else null. */
export function planDayNumber(plan: Plan | null | undefined, day: string) {
  if (!inPlan(plan, day)) return null
  return { n: dayDiff(day, plan.start) + 1, of: dayDiff(plan.end, plan.start) + 1 }
}

const STREAK_MILES = [7, 14, 21, 30, 50, 66, 100, 150, 200, 250, 300, 365]
const DAY_MILES = [7, 30, 66, 100]

/** Today's milestone, if any: a round streak once today counts, else a landmark day of the plan (including its last). */
export function milestoneOf(st: Streak, pn: { n: number; of: number } | null): { what: 'streak' | 'day'; n: number; of?: number } | null {
  if (st.todayCounts && (STREAK_MILES.includes(st.current) || (st.current > 365 && st.current % 100 === 0))) return { what: 'streak', n: st.current }
  if (pn && (DAY_MILES.includes(pn.n) || pn.n === pn.of)) return { what: 'day', n: pn.n, of: pn.of }
  return null
}

/** A starting water goal: about 35 ml per kg plus 600 for training, to the nearest 250, between 2 and 4 L. */
export function waterGoal(kg?: number) {
  if (!kg) return 2500
  return Math.min(4000, Math.max(2000, Math.round((kg * 35 + 600) / 250) * 250))
}
