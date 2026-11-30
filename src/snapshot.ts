/**
 * The weight snapshot: how much has come off (or gone on, for a gain goal) over a window,
 * measured from a real starting point to the latest weigh-in, both dated.
 */
import type { Unit } from './types'
import { S, history, sortedDays, today, unit } from './store'
import { weightSeries } from './stats'
import { convert } from './units'
import { addDays, dayDiff, round, shortDate } from './util'

export type SnapPeriod = 'week' | 'month' | 'plan' | 'all'
export const SNAP_NAME: Record<SnapPeriod, string> = { week: 'Week', month: 'Month', plan: 'This plan', all: 'All time' }

export interface Snapshot {
  period: SnapPeriod; unit: Unit
  /** The starting point. `declared` when it's the plan's starting weight rather than a weigh-in. */
  from: { d: string; v: number; declared?: boolean }
  to: { d: string; v: number }
  /** Signed: negative is a loss. */
  change: number
  days: number
  /** Weigh-ins from the start to the latest, the start included. */
  pts: { d: string; v: number }[]
  /** Weigh-ins after the start. */
  count: number
  /** -1 when the goal is to lose, +1 to gain. */
  dir: number
  /** Moved the way the goal points. */
  good: boolean
  perWeek?: number
  pct: number
  target?: number
  /** The work behind it: sessions logged and cardio minutes between the two dates. */
  workouts: number; cardioMin: number
}

/** How far a weigh-in may sit before a window's start and still count as its starting point. */
const SLACK = 3

function weightGoal() {
  const p = S.plan, g = p?.goals.find(x => x.metric === 'weight')
  return p && g ? { p, g } : null
}

/**
 * The windows worth offering. Two that start from the same point are the same snapshot, so only one
 * stays: this plan over the rest, then the week, then all time, then the month.
 */
export function snapPeriods(u: Unit = unit()): SnapPeriod[] {
  const wg = weightGoal(), t = today()
  const cands: SnapPeriod[] = ['week', 'month', ...(wg && wg.p.start <= t ? ['plan' as const] : []), 'all']
  const seen = new Set<string>(), keep = new Set<SnapPeriod>()
  for (const p of ['plan', 'week', 'all', 'month'] as SnapPeriod[]) {
    if (!cands.includes(p)) continue
    const s = snapshot(p, u)
    if ('empty' in s) { if (p === 'week' || p === 'month') keep.add(p); continue }
    const k = s.from.d + ':' + s.from.v
    if (!seen.has(k)) { seen.add(k); keep.add(p) }
  }
  return cands.filter(p => keep.has(p))
}

export function defaultPeriod(u: Unit = unit(), ps = snapPeriods(u)): SnapPeriod {
  return (['plan', 'all', 'month', 'week'] as SnapPeriod[]).find(p => ps.includes(p) && !('empty' in snapshot(p, u))) ?? ps[0] ?? 'week'
}

export function snapshot(period: SnapPeriod, u: Unit = unit()): Snapshot | { empty: string } {
  const w = weightSeries(u), t = today(), wg = weightGoal()
  if (w.length < 2 && !(period === 'plan' && wg?.g.start != null && w.length)) return { empty: 'Two weigh-ins and your snapshot starts.' }
  const last = w.at(-1)!
  let from: Snapshot['from'] | undefined
  if (period === 'all') from = w[0]
  else if (period === 'plan' && wg) {
    const start = wg.p.start
    // A weigh-in at the start beats the number typed into the plan; that number beats the first weigh-in after.
    from = [...w].reverse().find(p => p.d <= start && p.d >= addDays(start, -SLACK))
      ?? (wg.g.start != null ? { d: start, v: round(convert(wg.g.start, wg.p.unit, u), 1), declared: true } : w.find(p => p.d >= start))
  } else {
    const start = addDays(t, period === 'week' ? -7 : -30)
    from = [...w].reverse().find(p => p.d <= start && p.d >= addDays(start, -SLACK)) ?? w.find(p => p.d > start)
  }
  if (!from || from.d >= last.d) {
    return { empty: period === 'week' ? 'No weigh-ins this week yet to compare.' : period === 'month' ? 'Not enough weigh-ins in the last 30 days yet.' : 'Weigh in again and the snapshot fills in.' }
  }
  const pts = [from, ...w.filter(p => p.d > from!.d)]
  const change = round(last.v - from.v, 1), days = dayDiff(last.d, from.d)
  const target = wg ? round(convert(wg.g.target, wg.p.unit, u), 1) : undefined
  const dir = target != null ? Math.sign(target - from.v) || -1 : -1
  return {
    period, unit: u, from, to: last, change, days, pts, count: pts.length - 1, dir,
    good: change * dir > 0,
    // Under two weeks, a weekly rate mostly measures water.
    perWeek: days >= 14 ? round(change / days * 7, 1) : undefined,
    pct: round(change / from.v * 100, 1),
    target,
    workouts: history().filter(h => h.day > from!.d && h.day <= last.d).length,
    cardioMin: Math.round(sortedDays().filter(d => d.day > from!.d && d.day <= last.d).reduce((n, d) => n + d.cardio.reduce((m, c) => m + c.seconds / 60, 0), 0)),
  }
}

/** −6.4 / +1.2, with a real minus sign. */
export const signed = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + round(Math.abs(n), 1).toLocaleString('en-US')

/** "in 6 days", "in 5 weeks" */
export function spanText(days: number) {
  if (days < 14) return 'in ' + days + (days === 1 ? ' day' : ' days')
  const wk = Math.round(days / 7)
  return 'in ' + wk + ' weeks'
}

/** "Nov 24 – Nov 30" (the year only when the two differ) */
export function rangeText(a: string, b: string) {
  return shortDate(a) + (a.slice(0, 4) !== b.slice(0, 4) ? ', ' + a.slice(0, 4) : '') + ' – ' + shortDate(b)
}
