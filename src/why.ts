import { S, today, unit } from './store'
import { goalStatus } from './stats'
import { trackedFor } from './progression'
import { convert } from './units'
import { dayDiff, shortDate } from './util'
import type { Goal } from './types'

/**
 * The goal behind a session, said in real numbers: "Bench 405 by Dec 28 · about 40 lb to go · 19 days left".
 * It picks the soonest open goal for a lift in the session, or the body-weight goal when none fits.
 */
export function whyFor(names: string[]): string | null {
  const plan = S.plan, t = today(), u = unit()
  if (!plan?.goals?.length) return null
  // Variations count toward the main lift's goal: paused or close-grip bench builds the bench, front squats the squat.
  const LIKE: [string, RegExp][] = [['bench', /bench/i], ['squat', /squat/i], ['ohp', /overhead press|\bohp\b|military press/i], ['deadlift', /deadlift/i]]
  const lifts = new Set(names.flatMap(n => [trackedFor(n)?.id, ...LIKE.filter(([, re]) => re.test(n) && !/dumbbell|goblet|split|bulgarian/i.test(n)).map(([id]) => id)]).filter(Boolean))
  const open = (g: Goal) => (!g.by || g.by >= t) && !goalStatus(g, u).done
  const soonest = (a: Goal, b: Goal) => (a.by ?? '9999') < (b.by ?? '9999') ? -1 : 1
  const g = plan.goals.filter(g => g.metric === 'lift' && g.lift && lifts.has(g.lift) && open(g)).sort(soonest)[0]
    ?? plan.goals.filter(g => g.metric === 'weight' && !g.band && open(g)).sort(soonest)[0]
  if (!g) return null
  const s = goalStatus(g, u), target = convert(g.target, plan.unit, u)
  let gap: string | null = null
  if (g.metric === 'lift' && s.pct != null) {
    const left = Math.round(target * (1 - s.pct) / 5) * 5
    if (left > 0) gap = 'about ' + left + ' ' + u + ' to go'
  }
  if (g.metric === 'weight' && s.current != null) {
    const left = Math.round(Math.abs(s.current - target))
    if (left > 0) gap = left + ' ' + u + ' to go'
  }
  const days = g.by ? dayDiff(g.by, t) : null
  const label = g.label.replace(/\s*\([^)]*\)/g, '').trim()
  return [label + (g.by ? ' by ' + shortDate(g.by) : ''), gap, days == null ? null : days === 0 ? 'today' : days === 1 ? '1 day left' : days + ' days left'].filter(Boolean).join(' · ')
}
