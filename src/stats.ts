import type { DayDoc, Goal, Unit } from './types'
import { sumMacros } from './foods'
import { convert } from './units'
import { addDays, round } from './util'
import { bestByDay, bestLoad, review, TRACKED } from './progression'
import type { LiftGroup, Workout } from './types'
import { gym } from './store'
import { mileEstimate } from './plan'
import { history, S, sortedDays, unit } from './store'

export const totals = (d?: DayDoc) => sumMacros(d?.meals ?? [])

export function weightSeries(u: Unit = unit()) {
  return sortedDays().filter(d => d.checkin?.weight).map(d => ({ d: d.day, v: round(convert(d.checkin!.weight!, d.checkin!.unit, u), 1) }))
}
export function avgSeries(u: Unit = unit()) {
  const w = weightSeries(u)
  return w.map(p => {
    const from = addDays(p.d, -6)
    const win = w.filter(x => x.d >= from && x.d <= p.d)
    return { d: p.d, v: round(win.reduce((a, x) => a + x.v, 0) / win.length, 1), n: win.length }
  })
}
export function latestWeight(u: Unit = unit()) {
  const w = weightSeries(u), a = avgSeries(u)
  return { last: w.at(-1), avg: a.at(-1) }
}
/** Rate of change per week from a straight-line fit over the last 21 days. */
export function weeklyRate(u: Unit = unit()) {
  const w = weightSeries(u)
  if (w.length < 4) return undefined
  const end = w.at(-1)!.d, pts = w.filter(p => p.d >= addDays(end, -21))
  if (pts.length < 4) return undefined
  const xs = pts.map(p => (Date.parse(p.d) - Date.parse(pts[0].d)) / 864e5), ys = pts.map(p => p.v)
  const mx = xs.reduce((a, b) => a + b) / xs.length, my = ys.reduce((a, b) => a + b) / ys.length
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0)
  if (sxx < 1) return undefined
  return round(xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / sxx * 7, 2)
}

export function liftKeys(lift?: string) {
  const t = TRACKED.find(x => x.id === lift || x.label.toLowerCase() === (lift || '').toLowerCase())
  return t?.keys ?? []
}

export interface GoalStatus { current?: number; currentText: string; detail: string; pct?: number; done: boolean }

export function goalStatus(g: Goal, u: Unit = unit()): GoalStatus {
  if (g.metric === 'weight') {
    const { avg, last } = latestWeight(u)
    const cur = avg?.v ?? last?.v
    // Holding has no finish line, so it's never "reached" and has no progress bar.
    if (g.band) return { current: cur, currentText: cur != null ? cur + ' ' + u : 'No weigh-ins', detail: avg && avg.n >= 3 ? '7-day average' : last ? 'latest weigh-in' : 'Log a weigh-in', done: false }
    const start = g.start ?? weightSeries(u)[0]?.v
    const pct = cur != null && start != null && start !== g.target ? Math.max(0, Math.min(1, (start - cur) / (start - g.target))) : undefined
    return { current: cur, currentText: cur != null ? cur + ' ' + u : 'No weigh-ins', detail: avg && avg.n >= 3 ? '7-day average' : last ? 'latest weigh-in' : 'Log a weigh-in', pct, done: cur != null && (g.target < (start ?? Infinity) ? cur <= g.target : cur >= g.target) }
  }
  if (g.metric === 'lift') {
    const keys = liftKeys(g.lift)
    const singles = bestByDay(history(), keys, u, 'single')
    const est = bestByDay(history(), keys, u, 'e1rm')
    const last = [...singles, ...est].reduce((m, p) => p.d > m ? p.d : m, '')
    const since = last ? addDays(last, -56) : ''
    const top = (xs: { d: string; v: number }[], from = '') => xs.filter(p => p.d >= from).reduce((m, p) => p.v > m.v ? p : m, { d: '', v: 0 })
    const rs = top(singles, since), re = top(est, since), as = top(singles), ae = top(est)
    const cur = rs.v || undefined
    const parts = [re.v ? 'est. max ' + Math.round(re.v) + ' ' + u + ' (last 8 weeks)' : '', as.v > rs.v + 0.1 ? 'all-time single ' + round(as.v, 1) + ', ' + as.d.slice(5).replace('-', '/') : '', !rs.v && !re.v && ae.v ? 'all-time est. max ' + Math.round(ae.v) : ''].filter(Boolean)
    return {
      current: cur, currentText: rs.v ? round(rs.v, 1) + ' ' + u : re.v ? '~' + Math.round(re.v) + ' ' + u : 'No sets yet',
      detail: parts.join(' · ') || 'Log a working set to estimate',
      pct: Math.max(rs.v, re.v) ? Math.min(1, Math.max(rs.v, re.v) / g.target) : undefined, done: rs.v >= g.target || as.v >= g.target,
    }
  }
  if (g.metric === 'mile') {
    const m = mileEstimate(sortedDays())
    return {
      current: m?.seconds, currentText: m ? clockMin(m.seconds) : 'No runs yet',
      detail: m ? (m.kind === 'test' ? 'mile test, ' : 'estimate from ' + m.from + ', ') + m.day.slice(5).replace('-', '/') : 'Log a run with distance, or a mile test',
      pct: m ? Math.min(1, g.target / m.seconds) : undefined, done: m?.kind === 'test' && m.seconds <= g.target,
    }
  }
  if (g.metric === 'ldl' || g.metric === 'waist') {
    const k = g.metric
    const pts = sortedDays().filter(d => d.checkin?.[k] != null)
    const cur = pts.at(-1)?.checkin?.[k]
    return { current: cur, currentText: cur != null ? String(cur) + (k === 'ldl' ? ' mg/dL' : ' ' + (pts.at(-1)!.checkin!.lenUnit)) : 'Not logged yet', detail: cur != null ? 'latest, ' + pts.at(-1)!.day : 'Add it in a check-in', done: cur != null && cur <= g.target }
  }
  return { currentText: '—', detail: '', done: false }
}
const clockMin = (s: number) => Math.floor(s / 60) + ':' + String(Math.round(s % 60)).padStart(2, '0')

export function weekStats(monday: string) {
  const days = Array.from({ length: 7 }, (_, i) => S.days.get(addDays(monday, i)))
  const lifts = days.flatMap(d => d?.workouts ?? [])
  const cardioMin = days.reduce((n, d) => n + (d?.cardio ?? []).reduce((m, c) => m + c.seconds / 60, 0), 0)
  const foodDays = days.filter(d => d?.foodDone)
  const avg = foodDays.length ? sumMacros(foodDays.map(d => totals(d))) : undefined
  return {
    lifts: lifts.length, cardioMin: Math.round(cardioMin), foodDays: foodDays.length,
    avgCalories: avg ? Math.round(avg.calories / foodDays.length) : undefined,
    avgProtein: avg ? Math.round(avg.protein / foodDays.length) : undefined,
    weighIns: days.filter(d => d?.checkin?.weight).length,
  }
}

/** Review a logged group against everything lifted before that session. */
export function reviewH(g: LiftGroup, w: Workout, day?: string) {
  const gy = gym()
  return review(g, w.unit, gy && gy.unit === w.unit ? gy : undefined, g.target ? bestLoad(history(), g.name, g.target.reps, w.unit, day) : undefined)
}
