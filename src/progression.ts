import type { Gym, LiftGroup, LiftSet, PlanExercise, Target, Unit, Workout } from './types'
import { convert, isBarbell, roundToGym, shown } from './units'
import { round } from './util'

const aliases: Record<string, string> = {
  'strict raw bench': 'bench press (barbell)',
  'bench press': 'bench press (barbell)',
  'barbell bench press': 'bench press (barbell)',
  'paused bench': 'pause bench',
  'paused bench press': 'pause bench',
  'close-grip bench': 'bench press - close grip (barbell)',
  'close grip bench': 'bench press - close grip (barbell)',
  'back squat': 'squat (barbell)',
  'squat': 'squat (barbell)',
  'paused squat': 'pause squat (barbell)',
  'romanian deadlift': 'romanian deadlift (barbell)',
  'standing barbell overhead press': 'overhead press (barbell)',
  'overhead press': 'overhead press (barbell)',
  'overhead cable triceps extension': 'overhead triceps extension (cable)',
  'cable pressdown': 'triceps pushdown',
  'incline dumbbell press': 'incline bench press (dumbbell)',
  'incline barbell bench press': 'incline bench press (barbell)',
  'dumbbell bench press': 'bench press (dumbbell)',
  'dumbbell curl': 'bicep curl (dumbbell)',
  'ez-bar curl': 'ez bar biceps curl',
  'curl': 'bicep curl (barbell)',
  'barbell curl': 'bicep curl (barbell)',
  'lat pulldown': 'lat pulldown (machine)',
  'deadlift': 'deadlift (barbell)',
}
export const exKey = (name: string) => { const l = name.toLowerCase().replace(/\s+/g, ' ').trim(); return aliases[l] ?? l }

/** The headline lifts tracked on Progress, with the names that count toward each. */
export const TRACKED: { id: string; label: string; keys: string[] }[] = [
  { id: 'bench', label: 'Bench', keys: ['bench press (barbell)'] },
  { id: 'squat', label: 'Squat', keys: ['squat (barbell)'] },
  { id: 'ohp', label: 'Overhead press', keys: ['overhead press (barbell)'] },
  { id: 'deadlift', label: 'Deadlift', keys: ['deadlift (barbell)'] },
]
export function trackedFor(name: string) { const k = exKey(name); return TRACKED.find(t => t.keys.includes(k)) }

export const isWork = (s: LiftSet) => s.type === 'working' || s.type === 'single' || s.type === 'failure'
export const eligible = (s: LiftSet) => s.done !== false && isWork(s) && s.load > 0 && s.reps > 0 && s.reps <= 10
export const e1rm = (s: { load: number; reps: number }) => s.reps === 1 ? s.load : s.load * (1 + s.reps / 30)

const SMALL = /curl|raise|fly|extension|pressdown|pushdown|kickback|calf|shrug|face pull/i
const LOWER = /squat|deadlift|leg press|lunge|hip thrust|split squat/i
export function stepFor(name: string, unit: Unit, kind: 'small' | 'normal' | 'big') {
  const lb = { small: 2.5, normal: 5, big: 10 }[kind]
  return unit === 'lb' ? lb : lb / 2
}

/** The hardest a last set can be and still earn the next step: a heavy single may be RPE 9, work sets 8.5. */
const rpeCap = (t: Target) => t.sets * t.reps === 1 ? 9 : 8.5

export interface Past { day: string; group: LiftGroup; unit: Unit; workout: Workout }

/** Most recent group of this exercise, newest first. Prefer one done from the same plan day. */
export function lastPerformed(history: { day: string; w: Workout }[], name: string, planDayId?: string, planIndex?: number, allowMoved = true): Past | undefined {
  const key = exKey(name)
  let any: Past | undefined, sameDay: Past | undefined
  for (const { day, w } of history) {
    const mine = w.groups.filter(g => exKey(g.name) === key && g.sets.some(s => s.done !== false && s.reps > 0))
    if (!mine.length) continue
    if (planDayId && w.planDayId === planDayId) {
      const exact = planIndex == null ? mine[0] : mine.find(g => g.planIndex === planIndex)
      if (exact) return { day, group: exact, unit: w.unit, workout: w }
      // Same plan day, exercise moved: trust it only when the session has one group of this lift.
      if (allowMoved && !sameDay && mine.length === 1) sameDay = { day, group: mine[0], unit: w.unit, workout: w }
      continue
    }
    if (!any) any = { day, group: mine[0], unit: w.unit, workout: w }
  }
  return sameDay ?? any
}

/** Heaviest completed working load for a lift at or above a rep count, in `unit`. */
export function bestLoad(history: { day: string; w: Workout }[], name: string, reps: number, unit: Unit, before?: string) {
  const key = exKey(name)
  let best = 0
  for (const { day, w } of history) {
    if (before && day >= before) continue
    for (const g of w.groups) if (exKey(g.name) === key) for (const s of g.sets) if (s.done !== false && isWork(s) && s.reps >= reps) best = Math.max(best, convert(s.load, w.unit, unit))
  }
  return best
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor((s.length - 1) / 2)] }

export interface Review {
  ok: boolean
  done: number
  goal: number
  within: number
  total: number
  workSets: LiftSet[]
  text: string
  next?: Target
  reason: string
}

/** Compare what was done with what was prescribed, and say what comes next. */
export function review(g: LiftGroup, unit: Unit, gym: Gym | undefined, best?: number): Review {
  const t = g.target
  const work = g.sets.filter(s => s.done !== false && isWork(s) && s.reps > 0)
  const total = work.reduce((n, s) => n + s.reps, 0)
  const lo = work.length ? Math.min(...work.map(s => s.load)) : 0, hi = work.length ? Math.max(...work.map(s => s.load)) : 0
  const text = work.length ? work.map(s => s.reps).join(' / ') + (hi ? ' at ' + (hi - lo > 0.01 ? round(lo, 2) + '–' + loadText(hi, unit) : loadText(hi, unit)) : '') : 'No working sets logged'
  if (!t) return { ok: false, done: total, goal: total, within: total, total, workSets: work, text, reason: '' }
  const goal = t.sets * t.reps
  const within = work.slice(0, t.sets).reduce((n, s) => n + Math.min(s.reps, t.reps), 0)
  const minReps = t.repsMax ?? t.reps
  const loads = work.map(s => s.load)
  const base = loads.length ? median(loads) : t.load
  const uniform = loads.length > 0 && Math.max(...loads) - Math.min(...loads) < 0.01
  const rpes = work.flatMap(s => s.rpe == null ? [] : [s.rpe])
  const hardest = rpes.length ? Math.max(...rpes) : undefined
  let ok: boolean, reason: string, next: Target
  if (t.load > 0 && !t.repsMax) {
    // Load-driven lift: every prescribed rep done, with the last set no harder than the cap, earns the next step.
    const block = work.slice(0, t.sets), cap = rpeCap(t), single = goal === 1
    const full = within >= goal && block.every(s => s.load + 0.01 >= t.load)
    const lastRpe = block.at(-1)?.rpe
    ok = full && (lastRpe === undefined || lastRpe <= cap)
    const big = !SMALL.test(g.name) && lastRpe !== undefined && lastRpe <= 7.5 && best != null && t.load < best
    const kind = SMALL.test(g.name) ? 'small' : big ? 'big' : 'normal'
    let load = ok ? Math.max(t.load, Math.min(...block.map(s => s.load))) + stepFor(g.name, unit, kind) : base
    if (gym && gym.unit === unit) load = roundToGym(load, gym, g.name)
    next = { sets: t.sets, reps: t.reps, load: round(load, 2), type: t.type }
    reason = ok ? (single ? 'Single made' : 'All ' + goal + ' reps done') + (lastRpe != null ? (single ? ' at RPE ' : ', last set RPE ') + lastRpe : '') + (big ? ', still below your best: +' + stepFor(g.name, unit, 'big') + ' ' + unit : '') + '.'
      : within < goal ? (goal - within) + (goal - within === 1 ? ' rep' : ' reps') + ' short of ' + t.sets + ' × ' + t.reps + '.'
        : lastRpe !== undefined && lastRpe > cap ? (single ? 'Single made, but at RPE ' : 'All reps done, but the last set was RPE ') + lastRpe + '. Repeat until it’s ' + cap + ' or easier.' : 'Match the load on every set.'
    void hardest; void uniform
  } else {
    // Rep-range lift: add reps to the top of the range, then add the smallest load.
    const top = work.length >= t.sets && work.slice(0, t.sets).every(s => s.reps >= minReps)
    ok = top && base > 0
    let load = ok ? base + stepFor(g.name, unit, SMALL.test(g.name) ? 'small' : 'normal') : base
    if (gym && gym.unit === unit) load = roundToGym(load, gym, g.name)
    next = { sets: t.sets, reps: t.reps, repsMax: t.repsMax, load: round(load, 2), type: t.type }
    reason = ok ? 'Every set reached ' + minReps + ' reps.' : 'Build each set to ' + minReps + ' reps before adding load.'
  }
  return { ok, done: total, goal, within, total, workSets: work, text, next, reason }
}

export function loadText(load: number, unit: Unit) { return round(load, 2).toLocaleString('en-US') + ' ' + unit }

export function targetText(t: Target, unit: Unit, name = '', gym?: Gym, from: Unit = unit) {
  const reps = t.repsMax && t.repsMax !== t.reps ? t.reps + '–' + t.repsMax : String(t.reps)
  const load = t.load ? ' @ ' + loadText(shown(t.load, from, unit, name, gym), unit) : ''
  return t.sets + ' × ' + reps + load
}

/** Target for the next time this plan exercise is trained. Loads are in `unit`. */
export function nextTarget(pe: PlanExercise, planUnit: Unit, unit: Unit, history: { day: string; w: Workout }[], gym: Gym | undefined, planDayId?: string, planIndex?: number, siblings?: PlanExercise[]): { target: Target; from?: Past; cue: string } {
  const unique = !siblings || siblings.filter(x => exKey(x.name) === exKey(pe.name)).length <= 1
  const past = lastPerformed(history, pe.name, planDayId, planIndex, unique)
  const planLoad = pe.load ? convert(pe.load, planUnit, unit) : 0
  const fresh: Target = { sets: pe.sets, reps: pe.reps, repsMax: pe.repsMax, load: gym && gym.unit === unit && planLoad ? roundToGym(planLoad, gym, pe.name) : round(planLoad, 2), type: pe.type }
  let target = fresh
  if (past) {
    const g = past.group
    const gt = g.target ? { ...g.target, repsMax: g.target.repsMax ?? pe.repsMax, load: convert(g.target.load, past.unit, unit) } : undefined
    const asUnit: LiftGroup = { ...g, target: gt ?? { ...fresh, load: fresh.load || median(g.sets.filter(isWork).map(s => convert(s.load, past.unit, unit))) || 0 }, sets: g.sets.map(s => ({ ...s, load: convert(s.load, past.unit, unit) })) }
    const r = review(asUnit, unit, gym, bestLoad(history, pe.name, pe.reps, unit, past.day))
    if (r.next && (g.target || !pe.load)) target = { ...r.next, sets: pe.sets, reps: pe.reps, repsMax: pe.repsMax, type: pe.type }
    // The plan's load is a floor: a new block or a higher prescription wins over an older earned target.
    if (pe.load && fresh.load > target.load) target = fresh
  }
  const step = stepFor(pe.name, unit, SMALL.test(pe.name) ? 'small' : 'normal')
  if (target.load && !(gym && gym.unit === unit && isBarbell(pe.name))) { const g = unit === 'lb' ? 2.5 : 1.25; target = { ...target, load: round(Math.round(target.load / g) * g, 2) } }
  const cue = !target.load ? (target.repsMax ? 'Work up to ' + target.repsMax + ' reps a set' : '')
    : target.repsMax ? 'Add ' + step + ' ' + unit + ' once every set reaches ' + target.repsMax + ' reps'
      : target.sets * target.reps === 1 ? 'Next +' + step + ' ' + unit + ' after a single at RPE ' + rpeCap(target) + ' or easier'
        : 'Next +' + step + ' ' + unit + ' once all ' + target.sets * target.reps + ' reps are done, last set RPE ' + rpeCap(target) + ' or easier'
  return { target, from: past, cue }
}

/** Personal records set by a workout compared with everything before it. */
/** One record per exercise: a new best estimated max, else the heaviest weight lifted, else more load at a rep count. */
export interface LiftRecord { name: string; kind: 'max' | 'heaviest' | 'reps'; load: number; reps: number; e1rm: number; prev: number; unit: Unit }

export function findRecords(w: Workout, day: string, history: { day: string; w: Workout }[], unit: Unit): LiftRecord[] {
  const out: LiftRecord[] = []
  const best = new Map<string, { e: number; top: number; reps: Map<number, number> }>()
  for (const h of history) {
    if (h.day > day || h.w.id === w.id) continue
    for (const g of h.w.groups) for (const s of g.sets) {
      if (!eligible(s)) continue
      const k = exKey(g.name), load = convert(s.load, h.w.unit, unit)
      const b = best.get(k) ?? { e: 0, top: 0, reps: new Map() }
      b.e = Math.max(b.e, e1rm({ load, reps: s.reps }))
      b.top = Math.max(b.top, load)
      b.reps.set(s.reps, Math.max(b.reps.get(s.reps) ?? 0, load))
      best.set(k, b)
    }
  }
  for (const g of w.groups) {
    const k = exKey(g.name), b = best.get(k)
    if (!b) continue
    const sets = g.sets.filter(eligible).map(s => ({ ...s, load: convert(s.load, w.unit, unit) }))
    if (!sets.length) continue
    const top = sets.reduce((a, s) => e1rm(s) > e1rm(a) ? s : a)
    const heavy = sets.reduce((a, s) => s.load > a.load ? s : a)
    const at = (s: LiftSet, kind: LiftRecord['kind'], prev: number): LiftRecord => ({ name: g.name, kind, load: s.load, reps: s.reps, e1rm: round(e1rm(s), 0), prev, unit })
    if (e1rm(top) > b.e + 0.01) out.push(at(top, 'max', round(b.e, 0)))
    else if (heavy.load > b.top + 0.01) out.push(at(heavy, 'heaviest', b.top))
    else {
      const pr = sets.find(s => s.load > (b.reps.get(s.reps) ?? Infinity) + 0.01)
      if (pr) out.push(at(pr, 'reps', b.reps.get(pr.reps)!))
    }
  }
  return out
}

export function recordText(r: LiftRecord) {
  return r.name + ': ' + (r.kind === 'max' ? 'best estimated max, ' + loadText(r.e1rm, r.unit) + ' (' + loadText(r.load, r.unit) + ' × ' + r.reps + ')'
    : (r.kind === 'heaviest' ? 'heaviest weight, ' : 'rep record, ') + loadText(r.load, r.unit) + ' × ' + r.reps)
}

export function findPRs(w: Workout, day: string, history: { day: string; w: Workout }[], unit: Unit) {
  return findRecords(w, day, history, unit).map(recordText)
}

export function bestByDay(history: { day: string; w: Workout }[], keys: string[], unit: Unit, mode: 'e1rm' | 'single') {
  const m = new Map<string, number>()
  for (const { day, w } of history) for (const g of w.groups) {
    if (!keys.includes(exKey(g.name))) continue
    for (const s of g.sets) {
      if (!eligible(s)) continue
      if (mode === 'single' && s.reps !== 1) continue
      const load = convert(s.load, w.unit, unit)
      const v = mode === 'single' ? load : e1rm({ load, reps: s.reps })
      m.set(day, Math.max(m.get(day) ?? 0, v))
    }
  }
  return [...m.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([d, v]) => ({ d, v: round(v, 1) }))
}

export function records(history: { day: string; w: Workout }[], unit: Unit) {
  return TRACKED.map(t => {
    let single: { v: number; d: string } | undefined, est: { v: number; d: string; s: string } | undefined
    for (const { day, w } of history) for (const g of w.groups) {
      if (!t.keys.includes(exKey(g.name))) continue
      for (const s of g.sets) {
        if (!eligible(s)) continue
        const load = convert(s.load, w.unit, unit)
        if (s.reps === 1 && (!single || load > single.v)) single = { v: round(load, 1), d: day }
        const e = e1rm({ load, reps: s.reps })
        if (!est || e > est.v) est = { v: round(e, 0), d: day, s: loadText(round(load, 1), unit) + ' × ' + s.reps }
      }
    }
    return { ...t, single, est }
  }).filter(r => r.single || r.est)
}

export { isBarbell }
