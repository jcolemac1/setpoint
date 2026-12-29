/**
 * The realism engine: turns "lose 20 lb" or "look leaner" into a pace a person can keep,
 * an honest timeline, and the range of results that counts as on track at every point.
 * Pure functions: no store, no network.
 */
import type { Intake, Macros, Unit } from './types'
import { addDays, dayDiff, round } from './util'

export type Pace = 'steady' | 'moderate' | 'aggressive'
export type GoalKind = 'lose' | 'gain' | 'recomp' | 'strength' | 'maintain'
export const PACES: Pace[] = ['steady', 'moderate', 'aggressive']
export const PACE_NAME: Record<Pace, string> = { steady: 'Steady', moderate: 'Balanced', aggressive: 'Fast' }

/** What a person's words mean in numbers. Filled by Claude, or by `readGoalLocally` when offline. */
export interface GoalRead {
  kind: GoalKind
  headline: string
  /** Signed change in body weight, in the person's unit (−20 = lose 20). */
  weightChange?: number
  lift?: { id: string; name: string; target: number; current?: number }
  waistChange?: number
  wishWeeks?: number
  focus: string[]
  assumptions: string[]
}

export interface WeightModel { kind: 'weight'; start: string; startW: number; perWeek: number; target: number; unit: Unit }
/** `measure: 'single'` follows the heaviest single since the start. Without it, the lift is judged by its best estimated max. */
export interface LiftModel { kind: 'lift'; start: string; lift: string; name: string; startV: number; perWeek: number; target: number; unit: Unit; measure?: 'single' }
export type Model = WeightModel | LiftModel
export interface Milestone { day: string; week: number; label: string; low: number; high: number; mid: number }

export interface PaceOption {
  pace: Pace
  weeks: number
  end: string
  /** Signed change per week the plan aims for. */
  perWeek: number
  /** What this plan reaches by its end (may be part of the full goal). */
  reach: number
  part?: { n: number; of: number; totalWeeks: number }
  calories?: number
  floored?: boolean
  monthOne: string
  feel: string
  milestones: Milestone[]
  model?: Model
}

export interface Reality {
  headline: string
  verdict: 'fits' | 'tight' | 'unrealistic' | 'open'
  verdictText: string
  options: PaceOption[]
  recommended: Pace
  tdee?: number
  notes: string[]
}

const LB = 2.2046226
const ENERGY = (u: Unit) => u === 'lb' ? 3500 : 7700
/** Weekly change as a share of body weight. Above ~1 % a week, muscle loss and rebound climb steeply. */
export const LOSS_RATE: Record<Pace, number> = { steady: 0.005, moderate: 0.0075, aggressive: 0.01 }
const GAIN_RATE: Record<Pace, number> = { steady: 0.0015, moderate: 0.0025, aggressive: 0.004 }
const EXP_GAIN = { new: 1.3, regular: 1, experienced: 0.7 }
/** Monthly gain in a lift's estimated max, as a share of the current max. */
const LIFT_MONTH = { new: 0.04, regular: 0.02, experienced: 0.01 }
const LIFT_PACE: Record<Pace, number> = { steady: 0.75, moderate: 1, aggressive: 1.25 }
/** A single fat-loss plan runs at most this long; longer goals are split with maintenance between. */
export const MAX_CUT_WEEKS = 16
const MAX_GAIN_WEEKS = 24
const MIN_WEEKS = 4

export const calorieFloorFor = (sex?: string) => sex === 'female' ? 1200 : 1500

export function tdeeOf(i: Pick<Intake, 'weight' | 'heightCm' | 'age' | 'sex' | 'days'>, u: Unit) {
  if (!i.weight || !i.heightCm || !i.age) return undefined
  const kg = u === 'kg' ? i.weight : i.weight / LB
  const bmr = 10 * kg + 6.25 * i.heightCm - 5 * i.age + (i.sex === 'female' ? -161 : 5)
  return bmr * (1.35 + Math.min(i.days || 3, 6) * 0.05)
}

/** Macros for a calorie level: protein 2 g per kg of the lighter of now and goal weight (min 1.6 g/kg now), fat 27 %, carbs the rest. */
export function macrosFor(calories: number, weight: number, goalW: number, u: Unit): Macros {
  const kg = u === 'kg' ? weight : weight / LB, gkg = u === 'kg' ? goalW : goalW / LB
  const protein = Math.round(Math.max(Math.min(kg, gkg) * 2, kg * 1.6))
  const fat = Math.round((calories * 0.27) / 9)
  const carbs = Math.max(50, Math.round((calories - protein * 4 - fat * 9) / 4))
  return { calories, protein, carbs, fat }
}

const md = (d: string) => ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(d.slice(5, 7)) - 1] + ' ' + Number(d.slice(8, 10))
const amt = (n: number, u: string) => round(Math.abs(n), Math.abs(n) < 10 ? 1 : 0) + ' ' + u

/* ---------------- expected range at any point ---------------- */

/** Water and gut contents move the scale ±1 lb (0.5 kg) day to day; the band allows for it. */
const noise = (m: Model) => m.kind === 'weight' ? (m.unit === 'lb' ? 1 : 0.5) : Math.max(2.5, m.startV * 0.015)

/** The expected change so far and the range that counts as on track (magnitudes in the goal's direction). */
export function expected(m: Model, day: string) {
  const weeks = Math.max(0, dayDiff(day, m.start) / 7)
  const full = Math.abs((m.kind === 'weight' ? m.target - m.startW : m.target - m.startV))
  const mag = Math.min(full, Math.abs(m.perWeek) * weeks)
  const n = noise(m)
  return { weeks, mid: mag, low: Math.max(0, mag * 0.65 - n), high: Math.min(full + n, mag * 1.3 + n) }
}

export type Track = 'early' | 'on' | 'ahead' | 'behind' | 'wrong-way' | 'done'
/** Where someone stands against the plan: the point is that a "slow" month is often right on track. */
export function trackOf(m: Model, day: string, current: number | undefined): { track: Track; change?: number; exp: ReturnType<typeof expected>; text: string } {
  const exp = expected(m, day)
  const startV = m.kind === 'weight' ? m.startW : m.startV
  const dir = Math.sign(m.target - startV) || -1
  const u = m.unit
  if (current == null) return { track: 'early', exp, text: m.kind === 'weight' ? 'Log a few morning weigh-ins and this starts tracking.' : 'Log a session with this lift and this starts tracking.' }
  const change = round((current - startV) * dir, 1)
  const reached = dir < 0 ? current <= m.target : current >= m.target
  if (reached) return { track: 'done', change, exp, text: 'Goal reached.' }
  if (exp.weeks < 1.5) return { track: 'early', change, exp, text: m.kind === 'weight' ? 'Early days. The first two weeks mostly show water, so the trend matters more than any one weigh-in.' : 'Early days. Give it two weeks of training before reading the trend.' }
  const p = u === 'kg' ? 1 : 0
  const range = (exp.low > 0 ? round(exp.low, p) + '–' : 'up to ') + round(exp.high, p) + ' ' + u
  if (change < -noise(m)) return { track: 'wrong-way', change, exp, text: m.kind === 'weight' ? 'Moving the other way. Check the last two weeks of food logs before changing anything.' : 'Below where you started. Check sleep, food and rest before changing the plan.' }
  if (change < exp.low) return { track: 'behind', change, exp, text: 'Slower than planned: ' + amt(change, u) + ' so far, against ' + range + ' expected by now.' + (m.kind === 'weight' ? ' One honest week usually closes this.' : '') }
  if (change > exp.high) return { track: 'ahead', change, exp, text: 'Ahead of plan: ' + amt(change, u) + ' so far' + (m.kind === 'weight' && dir < 0 ? '. Faster isn’t better here; make sure you’re eating your target.' : '.') }
  return { track: 'on', change, exp, text: 'On track: ' + amt(change, u) + ' so far, ' + (exp.low > 0 ? 'inside the ' + range + ' expected' : 'with ' + range + ' expected') + ' after ' + Math.round(exp.weeks) + ' weeks.' }
}

/** Milestones every four weeks (and at the end) with the range that counts as on track. */
export function milestonesFor(m: Model, end: string): Milestone[] {
  const out: Milestone[] = []
  const total = Math.max(1, Math.round(dayDiff(end, m.start) / 7))
  const dir = (m.kind === 'weight' ? m.target - m.startW : m.target - m.startV) < 0 ? '−' : '+'
  for (let w = 4; w <= total; w += 4) out.push(at(w))
  if (!out.length || out.at(-1)!.week !== total) out.push(at(total))
  return out
  function at(week: number): Milestone {
    const day = week === total ? end : addDays(m.start, week * 7)
    const e = expected(m, day)
    const p = m.unit === 'kg' ? 1 : 0
    const lo = round(e.low, p), hi = round(e.high, p)
    return { day, week, mid: round(e.mid, 1), low: lo, high: hi, label: (lo > 0 ? dir + lo + ' to ' : 'up to ') + dir + hi + ' ' + m.unit }
  }
}

/* ---------------- reality check ---------------- */

export interface RealityInput {
  read: GoalRead
  unit: Unit
  weight?: number
  heightCm?: number
  age?: number
  sex?: 'male' | 'female'
  days: number
  experience: 'new' | 'regular' | 'experienced'
  start: string
  /** The lift's current estimated max, from history or what they typed. */
  liftNow?: number
}

export function realityCheck(x: RealityInput): Reality {
  const { read, unit: u } = x
  const tdee = tdeeOf({ weight: x.weight, heightCm: x.heightCm, age: x.age, sex: x.sex, days: x.days }, u)
  const notes: string[] = []
  if (read.kind === 'lose' && x.weight && read.weightChange) return weightReality(x, -Math.abs(read.weightChange), tdee, notes)
  if (read.kind === 'gain' && x.weight && read.weightChange) return weightReality(x, Math.abs(read.weightChange), tdee, notes)
  if (read.kind === 'strength' && read.lift && x.liftNow) return liftReality(x, read.lift, x.liftNow)
  // Recomposition, maintenance or not enough numbers yet: a fixed-length block with lifts and waist as the markers.
  const weeks = read.wishWeeks ? Math.min(16, Math.max(8, read.wishWeeks)) : 12
  const end = addDays(x.start, weeks * 7)
  const calories = tdee ? Math.round((read.kind === 'recomp' ? tdee * 0.95 : tdee) / 10) * 10 : undefined
  const opt: PaceOption = {
    pace: 'moderate', weeks, end, perWeek: 0, reach: 0, calories, milestones: [],
    monthOne: read.kind === 'recomp' ? 'Scale roughly flat; lifts creeping up; waist down a little. Photos and the tape show this better than the scale.' : 'Settling into the routine and finding your working weights.',
    feel: read.kind === 'recomp' ? 'Eat close to maintenance, train hard, lots of protein.' : 'Sustainable: the plan fits your week.',
  }
  return {
    headline: read.headline, verdict: 'open', recommended: 'moderate', tdee, notes,
    verdictText: read.kind === 'recomp' ? 'Changing shape without chasing the scale. Expect slow, visible change: ' + weeks + ' weeks is a fair first block.' : weeks + ' weeks is a fair first block for this.',
    options: [opt],
  }
}

function weightReality(x: RealityInput, change: number, tdee: number | undefined, notes: string[]): Reality {
  const u = x.unit, w = x.weight!, losing = change < 0
  const floor = calorieFloorFor(x.sex)
  const options = PACES.map((pace): PaceOption => {
    let rate = losing ? LOSS_RATE[pace] : GAIN_RATE[pace] * EXP_GAIN[x.experience]
    let calories: number | undefined, floored = false
    const avgW = w + change / 2
    if (tdee) {
      const delta = rate * avgW * ENERGY(u) / 7
      calories = Math.round((losing ? tdee - delta : tdee + delta) / 10) * 10
      if (losing && calories < floor) { floored = true; calories = floor; rate = Math.max(0.002, (tdee - floor) * 7 / ENERGY(u) / avgW) }
    }
    const perWeekAbs = rate * avgW
    const totalWeeks = Math.max(MIN_WEEKS, Math.ceil(Math.abs(change) / perWeekAbs))
    const cap = losing ? MAX_CUT_WEEKS : MAX_GAIN_WEEKS
    const parts = totalWeeks > cap + 4 ? Math.ceil(totalWeeks / cap) : 1
    const weeks = parts > 1 ? cap : totalWeeks
    const perWeek = round(Math.sign(change) * perWeekAbs, 2)
    const reach = parts > 1 ? round(perWeek * weeks, 1) : change
    const end = addDays(x.start, weeks * 7)
    const model: WeightModel = { kind: 'weight', start: x.start, startW: w, perWeek, target: round(w + reach, 1), unit: u }
    const m1 = expected(model, addDays(x.start, 28))
    const p = u === 'kg' ? 1 : 0
    return {
      pace, weeks, end, perWeek, reach, calories, floored, model, milestones: milestonesFor(model, end),
      part: parts > 1 ? { n: 1, of: parts, totalWeeks } : undefined,
      monthOne: (losing ? 'About ' : 'About +') + round(m1.mid, p) + ' ' + u + ' after four weeks; anywhere from ' + round(m1.low, p) + ' to ' + round(m1.high, p) + ' ' + u + ' is on track.',
      feel: losing
        ? pace === 'steady' ? 'Easiest to stick to. Hunger stays low and you keep the most strength.' : pace === 'moderate' ? 'The sweet spot for most people: steady results without wrecking training.' : 'Hard. Hungrier, lower energy in the gym. Best kept short.'
        : pace === 'steady' ? 'Slow and lean: the least fat gained along the way.' : pace === 'moderate' ? 'A steady build with modest fat gain.' : 'Faster size and strength, with more fat to trim later.',
    }
  })
  const fast = options[2]
  let verdict: Reality['verdict'] = 'open', verdictText = ''
  const wish = x.read.wishWeeks
  if (wish) {
    const need = Math.abs(change) / wish
    const pct = need / w * 100
    if (need <= Math.abs(options[1].perWeek) * 1.05) { verdict = 'fits'; verdictText = 'Your timeline works: ' + amt(change, u) + ' in ' + wish + ' weeks is a ' + PACE_NAME.moderate.toLowerCase() + ' pace.' }
    else if (need <= Math.abs(fast.perWeek) * 1.05) { verdict = 'tight'; verdictText = 'Possible in ' + wish + ' weeks, but only at the fast pace. Expect it to feel hard.' }
    else {
      verdict = 'unrealistic'
      const lo = Math.min(...options.map(o => o.part?.totalWeeks ?? o.weeks)), hi = Math.max(...options.map(o => o.part?.totalWeeks ?? o.weeks))
      verdictText = amt(change, u) + ' in ' + wish + ' weeks means ' + amt(need, u) + ' a week, about ' + round(pct, 1) + '% of your body weight every week. ' +
        (losing ? 'Past about 1% a week you lose muscle along with fat, and most of it comes back. ' : 'Faster than that is mostly fat, not muscle. ') +
        'A realistic timeline is ' + lo + '–' + hi + ' weeks, and it works.'
    }
  } else verdictText = amt(change, u) + (losing ? ' of fat' : '') + ' takes ' + Math.min(...options.map(o => o.part?.totalWeeks ?? o.weeks)) + '–' + Math.max(...options.map(o => o.part?.totalWeeks ?? o.weeks)) + ' weeks depending on pace. Pick the one you can live with.'
  if (options.some(o => o.floored)) notes.push('Calories never go below ' + calorieFloorFor(x.sex) + ' a day, so the faster paces are capped.')
  if (options.some(o => o.part)) notes.push('Big goals run in stages: a setpoint of up to ' + (losing ? MAX_CUT_WEEKS : MAX_GAIN_WEEKS) + ' weeks to a checkpoint, a few weeks holding there, then the next setpoint. The holds are what make the result stick.')
  if (!tdee) notes.push('Add age and height for calorie targets.')
  const recommended: Pace = verdict === 'tight' ? 'aggressive' : 'moderate'
  return { headline: x.read.headline, verdict, verdictText, options, recommended, tdee, notes }
}

function liftReality(x: RealityInput, lift: NonNullable<GoalRead['lift']>, now: number): Reality {
  const u = x.unit
  const lower = /squat|dead|leg|hip|thrust/i.test(lift.name + lift.id)
  const options = PACES.map((pace): PaceOption => {
    const perWeek = round(now * LIFT_MONTH[x.experience] * LIFT_PACE[pace] * (lower ? 1.3 : 1) / 4.33, 2)
    const gap = Math.max(0, lift.target - now)
    const totalWeeks = Math.max(MIN_WEEKS, Math.ceil(gap / Math.max(0.1, perWeek)))
    const parts = totalWeeks > MAX_GAIN_WEEKS + 4 ? Math.ceil(totalWeeks / MAX_GAIN_WEEKS) : 1
    const weeks = parts > 1 ? MAX_GAIN_WEEKS : totalWeeks
    const end = addDays(x.start, weeks * 7)
    const reach = parts > 1 ? round(perWeek * weeks, 0) : gap
    const model: LiftModel = { kind: 'lift', start: x.start, lift: lift.id, name: lift.name, startV: now, perWeek, target: round(now + reach, 0), unit: u }
    return {
      pace, weeks, end, perWeek, reach, model, milestones: milestonesFor(model, end), part: parts > 1 ? { n: 1, of: parts, totalWeeks } : undefined,
      monthOne: 'Estimated max up about ' + amt(perWeek * 4, u) + ' after four weeks.',
      feel: pace === 'steady' ? 'Fewer heavy days, more room for life.' : pace === 'moderate' ? 'Heavy work twice a week with built-in back-offs.' : 'High frequency and volume on this lift. Recovery has to be good.',
    }
  })
  const wish = x.read.wishWeeks
  const need = wish ? (lift.target - now) / wish : 0
  const verdict: Reality['verdict'] = !wish ? 'open' : need <= options[1].perWeek * 1.05 ? 'fits' : need <= options[2].perWeek * 1.05 ? 'tight' : 'unrealistic'
  const lo = Math.min(...options.map(o => o.part?.totalWeeks ?? o.weeks)), hi = Math.max(...options.map(o => o.part?.totalWeeks ?? o.weeks))
  const verdictText = verdict === 'unrealistic' ? 'From about ' + now + ' to ' + lift.target + ' ' + u + ' in ' + wish + ' weeks is faster than strength is built at your level. ' + lo + '–' + hi + ' weeks is realistic.'
    : verdict === 'fits' ? 'Your timeline works at a balanced pace.' : verdict === 'tight' ? 'Possible in ' + wish + ' weeks at the fast pace.' : 'From about ' + now + ' to ' + lift.target + ' ' + u + ' takes ' + lo + '–' + hi + ' weeks at your level.'
  return { headline: x.read.headline, verdict, verdictText, options, recommended: verdict === 'tight' ? 'aggressive' : 'moderate', notes: [] }
}

/* ---------------- reading goals without Claude ---------------- */

const WORDS: [RegExp, GoalKind, string][] = [
  [/lean|tone|toned|shred|cut|definition|defined|abs|belly|waist|slim/i, 'lose', 'Lean out'],
  [/glute|booty|butt|arms|back|shoulder|chest|legs|shape/i, 'recomp', 'Build muscle and change shape'],
  [/bulk|bigger|size|mass|gain (?:weight|muscle)|put on|muscle/i, 'gain', 'Build size'],
  [/strong|strength|pr\b|1rm|max/i, 'strength', 'Get stronger'],
]

/** A best-effort read used when Claude can't be reached. Claude's read is preferred: it handles phrasing this can't. */
export function readGoalLocally(text: string, u: Unit, weight?: number): GoalRead {
  const t = text.toLowerCase()
  const wish = wishWeeksOf(t)
  const m = t.match(/(lose|drop|shed|cut|gain|put on|add)\s+(\d+(?:\.\d+)?)\s*(lb|lbs|pounds?|kg|kilos?)/)
  if (m) {
    const n = Number(m[2]) * (/kg|kilo/.test(m[3]) ? (u === 'lb' ? LB : 1) : (u === 'kg' ? 1 / LB : 1))
    const losing = /lose|drop|shed|cut/.test(m[1])
    return { kind: losing ? 'lose' : 'gain', headline: (losing ? 'Lose ' : 'Gain ') + round(n, 0) + ' ' + u, weightChange: round(losing ? -n : n, 1), wishWeeks: wish, focus: [], assumptions: [] }
  }
  const lift = t.match(/(bench|squat|deadlift|overhead press|ohp)\D{0,12}(\d{2,3})/)
  if (lift) {
    const id = lift[1] === 'overhead press' ? 'ohp' : lift[1]
    return { kind: 'strength', headline: lift[1][0].toUpperCase() + lift[1].slice(1) + ' ' + lift[2] + ' ' + u, lift: { id, name: id === 'ohp' ? 'Overhead press' : lift[1][0].toUpperCase() + lift[1].slice(1), target: Number(lift[2]) }, wishWeeks: wish, focus: [], assumptions: [] }
  }
  for (const [re, kind, headline] of WORDS) if (re.test(t)) {
    if (kind === 'lose' && weight) {
      const n = round(weight * 0.06, 0)
      return { kind, headline: 'Lean out: about ' + n + ' ' + u + ' of fat', weightChange: -n, wishWeeks: wish, focus: [], assumptions: ['“Leaner” read as losing about 6% of your body weight while keeping your strength. Change the number if you have one in mind.'] }
    }
    if (kind === 'gain' && weight) {
      const n = round(weight * 0.04, 0)
      return { kind, headline: 'Build size: about ' + n + ' ' + u + ' of lean gain', weightChange: n, wishWeeks: wish, focus: [], assumptions: ['“Bigger” read as gaining about 4% of your body weight slowly, so most of it is muscle.'] }
    }
    return { kind, headline, wishWeeks: wish, focus: [], assumptions: [] }
  }
  return { kind: 'recomp', headline: 'Get fitter and stronger', wishWeeks: wish, focus: [], assumptions: ['Read as general fitness: a balanced block with strength and conditioning.'] }
}

export function wishWeeksOf(t: string): number | undefined {
  const m = t.match(/(?:in|within|over|next)\s+(?:a|one|1|(\d+|two|three|four|six))\s*(week|month|wk|mo)/)
  if (m) {
    const n = m[1] ? ({ two: 2, three: 3, four: 4, six: 6 } as Record<string, number>)[m[1]] ?? Number(m[1]) : 1
    return /mo/.test(m[2]) ? Math.round(n * 4.33) : n
  }
  if (/by summer/.test(t)) return undefined
  return undefined
}
