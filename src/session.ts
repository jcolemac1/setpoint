import type { LiftGroup, LiftSet, PlanDay, Workout } from './types'
import { S, gym, history, setActive, today, unit } from './store'
import { isBarbell, roundToGym, standardGym } from './units'
import { lastPerformed, nextTarget } from './progression'
import { defaultRest } from './plan'
import { round, uid } from './util'

export function buildFromPlan(pd: PlanDay): Workout {
  const u = unit(), g = gym(), plan = S.plan!
  const hist = history()
  const groups: LiftGroup[] = pd.exercises.map((pe, i) => {
    const { target } = nextTarget(pe, plan.unit, u, hist, g && g.unit === u ? g : undefined, pd.id, i, pd.exercises)
    const sets: LiftSet[] = Array.from({ length: target.sets }, () => ({ type: pe.type === 'single' ? 'single' : 'working', load: target.load, reps: target.reps }))
    return { name: pe.name, planIndex: i, target, rest: pe.rest || defaultRest(pe.name, pe.type), cue: pe.cue, sets }
  })
  return { id: uid(), title: pd.title, planDayId: pd.id, unit: u, started: Date.now(), groups, source: 'setpoint' }
}

export function blankWorkout(title = 'Workout'): Workout {
  return { id: uid(), title, unit: unit(), started: Date.now(), groups: [], source: 'setpoint' }
}

export function newGroup(name: string): LiftGroup {
  const u = unit()
  const past = lastPerformed(history(), name)
  const sets: LiftSet[] = past
    ? past.group.sets.filter(s => s.type !== 'warmup').slice(0, 4).map(s => ({ type: s.type, load: past.unit === u ? s.load : round(s.load * (u === 'kg' ? 1 / 2.2046226 : 2.2046226), 1), reps: s.reps }))
    : [{ type: 'working', load: 0, reps: 8 }, { type: 'working', load: 0, reps: 8 }, { type: 'working', load: 0, reps: 8 }]
  return { name, rest: defaultRest(name, 'working'), sets }
}

/** A warm-up ramp to the first working load, rounded to plates. */
export function warmupRamp(g: LiftGroup, unitOf: 'lb' | 'kg'): LiftSet[] {
  const work = g.sets.find(s => s.type !== 'warmup')?.load || g.target?.load || 0
  const gy = gym()?.unit === unitOf ? gym()! : standardGym(unitOf)
  if (!work || !isBarbell(g.name) || work < gy.bar * 1.6) return []
  const steps: [number, number][] = work >= gy.bar * 4 ? [[0.4, 5], [0.6, 3], [0.8, 2]] : [[0.5, 5], [0.75, 3]]
  const out: LiftSet[] = [{ type: 'warmup', load: gy.bar, reps: 8 }]
  for (const [p, r] of steps) {
    const l = roundToGym(work * p, gy, g.name)
    if (l > out.at(-1)!.load && l < work) out.push({ type: 'warmup', load: l, reps: r })
  }
  return out
}

export function startWorkout(w: Workout) {
  S.showWorkout = true
  setActive(w, true)
}

export const workoutDay = (w: Workout) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: S.profile?.tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(w.started)) } catch { return today() }
}
