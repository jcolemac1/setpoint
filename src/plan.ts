import type { Cardio, CardioWeek, DayDoc, Intake, Macros, Plan, PlanDay, PlanExercise, Unit } from './types'
import { addDays, dayDiff, mondayOf, round, uid, weekdayOf } from './util'
import { mph } from './units'

export function planDayFor(plan: Plan | null | undefined, day: string): PlanDay | undefined {
  if (!plan) return
  const wd = weekdayOf(day)
  return plan.days.find(d => d.weekday === wd)
}

/** Whether a day was marked as a flexible day (set by the store, so this module needn't import it). */
export const flexHook: { isFlex?: (day: string) => boolean } = {}

export function phaseFor(plan: Plan | null | undefined, day: string) {
  if (!plan?.phases?.length) return undefined
  const sorted = [...plan.phases].sort((a, b) => a.start < b.start ? -1 : 1)
  let cur = sorted.filter(p => p.start <= day).at(-1)
  if (!cur) cur = sorted[0]
  const i = sorted.indexOf(cur)
  const next = sorted[i + 1]
  // A weekly check-in can override the phase's targets from its start date until the phase ends.
  const adj = (plan.adjust ?? []).filter(a => a.start >= cur!.start && a.start <= day && (!next || a.start < next.start)).sort((a, b) => a.start < b.start ? -1 : 1).at(-1)
  const regular = adj ? adj.targets : cur.targets
  const flex = cur.flex ? (adj?.flex ?? cur.flex) : null
  const flexDay = !!flex && !!flexHook.isFlex?.(day)
  return { ...cur, targets: flexDay ? flex : regular, regular, flexTargets: flex, flexDay, base: cur.targets, adjusted: adj?.start, index: i, end: next ? addDays(next.start, -1) : plan.end }
}

export function targetsFor(plan: Plan | null | undefined, day: string): Macros | null {
  return phaseFor(plan, day)?.targets ?? null
}

export function weekIndex(plan: Plan, day: string) {
  const weeks = plan.cardio?.weeks ?? []
  let idx = -1
  for (let i = 0; i < weeks.length; i++) if (weeks[i].start <= day) idx = i
  // The last week repeats when it's marked to, or when it's the only one; otherwise the schedule has ended.
  if (idx >= 0 && dayDiff(day, weeks[idx].start) > 6 && idx === weeks.length - 1 && !weeks[idx].repeat && weeks.length > 1) return -1
  return idx
}

export interface CardioRx { weekday: number; day: string; activity: string; mode: string; brief: string; minutes: number; focus: string; week: number }

export function cardioWeek(plan: Plan | null | undefined, anyDay: string): { rows: CardioRx[]; week?: CardioWeek; index: number } {
  if (!plan?.cardio?.slots?.length) return { rows: [], index: -1 }
  const mon = mondayOf(anyDay)
  const idx = weekIndex(plan, mon) >= 0 ? weekIndex(plan, mon) : weekIndex(plan, addDays(mon, 6))
  const w = plan.cardio.weeks[idx]
  if (!w) return { rows: [], index: -1 }
  const rows = plan.cardio.slots.map((s, j) => ({
    weekday: s.weekday, day: addDays(mon, s.weekday), activity: s.activity, mode: s.mode,
    brief: w.briefs?.[j] || s.brief, minutes: w.minutes[j] ?? 0, focus: w.focus, week: idx,
  }))
  return { rows, week: w, index: idx }
}
export function cardioFor(plan: Plan | null | undefined, day: string) {
  return cardioWeek(plan, day).rows.find(r => r.day === day)
}

export const cardioMinutes = (c: Cardio[]) => c.reduce((n, x) => n + x.seconds / 60, 0)

export function defaultRest(name: string, type: string) {
  const n = name.toLowerCase()
  if (type === 'single') return 240
  if (/bench|squat|deadlift/.test(n) && !/split|goblet|dumbbell/.test(n)) return 180
  if (/overhead press|row|pulldown|pull-up|chin/.test(n)) return 150
  if (/curl|raise|fly|extension|pressdown|pushdown|calf|crunch|dead bug|pallof|plank/.test(n)) return 75
  return 120
}

/** Parse the old app's prescription text, e.g. "3 × 8–10" or "1 × 1 · 345–355 lb". */
export function parseRx(text: string) {
  const reps = text.match(/×\s*(\d+)(?:\s*[–-]\s*(\d+))?/)
  const load = text.match(/(\d+(?:\.\d+)?)\s*[–-]\s*(\d+(?:\.\d+)?)\s*(lb|kg)/)
  return {
    repsMax: reps?.[2] ? Number(reps[2]) : undefined,
    loadMax: load ? Number(load[2]) : undefined,
    per: /per leg/.test(text) ? 'leg' as const : /per side/.test(text) ? 'side' as const : /\d\s*m\b/.test(text) ? 'm' as const : undefined,
  }
}

export function bmr(i: Intake, unit: Unit) {
  if (!i.weight || !i.heightCm || !i.age) return undefined
  const kg = unit === 'kg' ? i.weight : i.weight / 2.2046226
  return 10 * kg + 6.25 * i.heightCm - 5 * i.age + (i.sex === 'female' ? -161 : 5)
}

/** Calorie and macro targets from the Mifflin–St Jeor equation, shown with their method. */
export function macroTargets(i: Intake, unit: Unit): { targets: Macros | null; method: string } {
  const b = bmr(i, unit)
  if (!b) return { targets: null, method: 'Add age, height and weight to calculate targets.' }
  const activity = 1.35 + Math.min(i.days, 6) * 0.05
  const tdee = b * activity
  const kg = unit === 'kg' ? i.weight! : i.weight! / 2.2046226
  const goalKg = i.targetWeight ? (unit === 'kg' ? i.targetWeight : i.targetWeight / 2.2046226) : kg
  const dir = goalKg < kg - 1 ? 'lose' : goalKg > kg + 1 ? 'gain' : 'keep'
  const calories = Math.round((tdee * (dir === 'lose' ? 0.8 : dir === 'gain' ? 1.08 : 1)) / 10) * 10
  const protein = Math.round(Math.max(goalKg, kg * 0.85) * 2.0)
  const fat = Math.round((calories * 0.27) / 9)
  const carbs = Math.max(50, Math.round((calories - protein * 4 - fat * 9) / 4))
  return {
    targets: { calories, protein, carbs, fat },
    method: 'Mifflin–St Jeor resting energy ' + Math.round(b) + ' kcal × ' + round(activity, 2) + ' for ' + i.days + ' training days = ' + Math.round(tdee) + ' kcal' +
      (dir === 'lose' ? ', minus 20% to lose fat' : dir === 'gain' ? ', plus 8% to gain' : ' to maintain') +
      '. Protein 2 g per kg of goal weight; fat 27% of calories; carbs fill the rest. Estimates only: check with your doctor before big changes.',
  }
}

const T = (name: string, sets: number, reps: number, repsMax?: number, type: PlanExercise['type'] = 'working'): PlanExercise =>
  ({ name, sets, reps, repsMax, load: 0, type, rest: defaultRest(name, type) })

/** A dependable starting program when Claude isn't available. */
export function templatePlan(i: Intake, unit: Unit, name: string): Plan {
  const gym = i.equipment
  const sq = gym === 'full' ? 'Back squat' : gym === 'dumbbells' ? 'Goblet squat' : 'Split squat'
  const press = gym === 'full' ? 'Bench press' : gym === 'dumbbells' ? 'Dumbbell bench press' : 'Push-up'
  const row = gym === 'full' ? 'Chest-supported row' : gym === 'dumbbells' ? 'One-arm dumbbell row' : 'Inverted row'
  const hinge = gym === 'full' ? 'Romanian deadlift' : gym === 'dumbbells' ? 'Dumbbell Romanian deadlift' : 'Single-leg hip hinge'
  const glute = gym === 'full' ? 'Barbell hip thrust' : 'Glute bridge'
  const ohp = gym === 'full' ? 'Standing barbell overhead press' : gym === 'dumbbells' ? 'Seated dumbbell press' : 'Pike push-up'
  const pull = gym === 'full' ? 'Lat pulldown' : gym === 'dumbbells' ? 'Dumbbell pullover' : 'Band pulldown'
  const lower: PlanExercise[] = [T(sq, 3, 6, 8), T(hinge, 3, 8, 10), T(glute, 3, 10, 12), T('Standing calf raise', 2, 12, 15), T('Dead bug', 2, 8, 10)]
  const upper: PlanExercise[] = [T(press, 3, 6, 8), T(row, 3, 8, 10), T(ohp, 3, 8, 10), T(pull, 3, 10, 12), T('Lateral raise', 2, 12, 15), T('Dumbbell curl', 2, 10, 12)]
  const full: PlanExercise[] = [T(sq, 3, 8, 10), T(press, 3, 8, 10), T(row, 3, 10, 12), T(hinge, 2, 10, 12), T('Lateral raise', 2, 12, 15)]
  const n = Math.min(6, Math.max(2, i.days))
  const layouts: Record<number, [number, string, PlanExercise[]][]> = {
    2: [[0, 'Full body A', full], [3, 'Full body B', upper]],
    3: [[0, 'Full body A', full], [2, 'Upper', upper], [4, 'Lower', lower]],
    4: [[0, 'Upper A', upper], [1, 'Lower A', lower], [3, 'Upper B', upper], [4, 'Lower B', lower]],
    5: [[0, 'Upper A', upper], [1, 'Lower A', lower], [3, 'Upper B', upper], [4, 'Lower B', lower], [5, 'Full body', full]],
    6: [[0, 'Upper A', upper], [1, 'Lower A', lower], [2, 'Full body', full], [3, 'Upper B', upper], [4, 'Lower B', lower], [5, 'Full body', full]],
  }
  const it = i.weight != null ? i : undefined
  const m = it ? macroTargets(i, unit).targets : null
  return {
    kind: 'plan', v: 1, name, start: i.start, end: i.end, unit,
    days: layouts[n].map(([weekday, title, ex]) => ({ id: uid(), weekday, title, exercises: ex.map(e => ({ ...e })) })),
    cardio: { slots: [], weeks: [] },
    phases: [{ start: i.start, title: 'Block 1', targets: m }],
    goals: [],
    rules: [{ title: 'How loads move', text: 'Work each set to the top of its rep range with about two reps in reserve, then add the smallest load step.' }],
    by: 'template',
  }
}

export function weekOf(days: Map<string, DayDoc>, anyDay: string) {
  const mon = mondayOf(anyDay)
  return Array.from({ length: 7 }, (_, j) => { const d = addDays(mon, j); return { day: d, doc: days.get(d) } })
}

/** Current mile estimate: a logged mile test, or Riegel's formula from the best recent run. */
export function mileEstimate(days: DayDoc[]): { seconds: number; kind: 'test' | 'estimate'; day: string; from: string } | undefined {
  let test: { seconds: number; day: string } | undefined
  let best: { seconds: number; day: string; from: string } | undefined
  for (const d of days) for (const c of d.cardio) {
    if (c.mileTest && c.seconds > 0) { if (!test || c.seconds < test.seconds) test = { seconds: c.seconds, day: d.day }; continue }
    const runLike = /run|jog|mile/i.test(c.activity) || (c.speed && mph(c.speed) >= 4.5)
    if (!runLike || !c.miles || c.miles < 0.25 || c.seconds < 60) continue
    const est = c.seconds * (1 / c.miles) ** 1.06
    if (!best || est < best.seconds) best = { seconds: est, day: d.day, from: round(c.miles, 2) + ' mi in ' + Math.round(c.seconds / 60) + ' min' }
  }
  if (test) return { ...test, kind: 'test', from: 'mile test' }
  return best ? { ...best, kind: 'estimate' } : undefined
}
