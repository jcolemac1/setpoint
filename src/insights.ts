import type { LiftGroup, Macros, NutriCheck, Plan, PlanDay, Readiness, ReadyLevel, TestPlan, Unit, Workout } from './types'
import { S, gym, history, sortedDays, today, unit } from './store'
import { addDays, clamp, dayDiff, mondayOf, round, weekdayOf } from './util'
import { convert, isBarbell, roundToGym, standardGym } from './units'
import { cardioWeek, phaseFor, planDayFor } from './plan'
import { avgSeries, totals, weeklyRate } from './stats'
import { bestByDay, e1rm, eligible, exKey, findPRs, isWork, review, TRACKED } from './progression'
import { AREAS, DEFAULT_VOLUME, MUSCLES, areasFor, musclesFor, volumeOf, type Muscle } from './muscles'

export const ENERGY = (u: Unit) => u === 'lb' ? 3500 : 7700
const avg = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN

function fit(pts: { x: number; y: number }[]) {
  const n = pts.length
  const mx = avg(pts.map(p => p.x)), my = avg(pts.map(p => p.y))
  const sxx = pts.reduce((a, p) => a + (p.x - mx) ** 2, 0)
  const slope = sxx > 0 ? pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0) / sxx : 0
  return { slope, at: (x: number) => my + slope * (x - mx), n }
}

/** Load rounded to something you can actually set up: plates for barbells, 2.5 lb / 1.25 kg otherwise. */
export function roundLoad(load: number, name: string, u: Unit) {
  const g = gym()
  const gy = g && g.unit === u ? g : standardGym(u)
  if (isBarbell(name)) return roundToGym(load, gy, name)
  const step = u === 'lb' ? 2.5 : 1.25
  return round(Math.round(load / step) * step, 2)
}

/* ====================== nutrition: expenditure and the weekly check-in ====================== */

export interface Expenditure {
  conf: 'none' | 'low' | 'medium' | 'high'
  tdee?: number; observed?: number; intake?: number; rate?: number; trend?: [number, number]
  days: number; weighIns: number; span: number; from: string; to: string; need: string[]; prior?: NutriCheck
}

export function nutriList() { return [...S.nutri.values()].sort((a, b) => a.day < b.day ? -1 : 1) }

/** Energy out = energy in − change in stored energy, from complete food days and a fitted weight trend over 21 days. */
export function expenditure(end = today(), u: Unit = unit()): Expenditure {
  const to = S.days.get(end)?.foodDone ? end : addDays(end, -1)
  const from = addDays(to, -20)
  const days = sortedDays().filter(d => d.day >= from && d.day <= to)
  const food = days.filter(d => d.foodDone && d.meals.length)
  const w = days.filter(d => d.checkin?.weight).map(d => ({ d: d.day, v: convert(d.checkin!.weight!, d.checkin!.unit, u) }))
  const span = w.length > 1 ? dayDiff(w.at(-1)!.d, w[0].d) : 0
  const prior = nutriList().filter(n => n.day < end).at(-1)
  const need: string[] = []
  if (food.length < 7) need.push((7 - food.length) + ' more complete food ' + (7 - food.length === 1 ? 'day' : 'days'))
  if (w.length < 5) need.push((5 - w.length) + ' more ' + (5 - w.length === 1 ? 'weigh-in' : 'weigh-ins'))
  if (span < 10) need.push('weigh-ins spread over at least 10 days')
  const base = { days: food.length, weighIns: w.length, span, from, to, need, prior }
  if (need.length) return { conf: 'none', ...base }
  const conf = food.length >= 14 && w.length >= 12 && span >= 18 ? 'high' : food.length >= 10 && w.length >= 8 && span >= 13 ? 'medium' : 'low'
  const intake = avg(food.map(d => totals(d).calories))
  const f = fit(w.map(p => ({ x: dayDiff(p.d, from), y: p.v })))
  const observed = intake - f.slope * ENERGY(u)
  let tdee = observed
  // Move from the last check-in toward the new reading, at most 250 kcal a week, so one noisy week can't swing targets.
  if (prior && dayDiff(end, prior.day) <= 21) tdee = prior.tdee + clamp((conf === 'high' ? 0.8 : conf === 'medium' ? 0.6 : 0.4) * (observed - prior.tdee), -250, 250)
  return { conf, ...base, tdee: Math.round(tdee / 10) * 10, observed: Math.round(observed), intake: Math.round(intake), rate: round(f.slope * 7, 2), trend: [round(f.at(dayDiff(w[0].d, from)), 1), round(f.at(dayDiff(w.at(-1)!.d, from)), 1)] }
}

/** Days from `from` (inclusive) to `to` (exclusive) that fall in a phase with calorie targets: the days that count toward a cut or bulk. */
export function activeDays(plan: Plan, from: string, to: string) {
  let n = 0
  for (let d = from; d < to && n < 800; d = addDays(d, 1)) if (phaseFor(plan, d)?.base) n++
  return n
}

export interface RateChoice { rate: number; needed?: number; maintenance: boolean; why: string; max: number }

export function suggestRate(exp: Expenditure, u: Unit = unit()): RateChoice {
  const plan = S.plan, t = today()
  const bw = exp.trend?.[1] ?? avgSeries(u).at(-1)?.v ?? 0
  const max = round(bw * 0.01, 2)
  const step = u === 'lb' ? 0.25 : 0.1
  const snap = (r: number) => round(Math.round(clamp(r, -max, max / 2) / step) * step, 2)
  const ph = plan ? phaseFor(plan, t) : undefined
  if (plan && ph && !ph.base) return { rate: 0, maintenance: true, max, why: ph.title + ' has no calorie target, so the check-in aims to hold your weight.' }
  const wg = plan?.goals.find(g => g.metric === 'weight')
  if (plan && wg?.band && bw && Math.abs(bw - convert(wg.target, plan.unit, u)) <= convert(wg.band, plan.unit, u)) {
    return { rate: 0, maintenance: false, max, why: 'Your plan holds ' + round(convert(wg.target, plan.unit, u), 1) + ' ' + u + ', give or take ' + round(convert(wg.band, plan.unit, u), 1) + ', and you’re inside that. This keeps your weight steady.' }
  }
  if (plan && wg && wg.by && wg.by > t && bw) {
    const goal = convert(wg.target, plan.unit, u), days = activeDays(plan, t, wg.by)
    if (days >= 7) {
      const needed = round((goal - bw) / (days / 7), 2)
      return { rate: snap(needed), needed, maintenance: false, max, why: 'Reaching ' + round(goal, 1) + ' ' + u + ' by ' + wg.by.slice(5).replace('-', '/') + ' takes ' + (needed > 0 ? '+' : '') + needed + ' ' + u + '/week over the ' + Math.round(days / 7) + ' weeks left with a calorie target' + (Math.abs(needed) > max ? '. That’s faster than 1% of body weight a week, so the check-in caps it.' : '.') }
    }
  }
  if (ph?.base && exp.tdee) return { rate: snap((weeklyAvg(ph.base, ph.flex, ph.flexPerWeek) - exp.tdee) * 7 / ENERGY(u)), maintenance: false, max, why: 'Matches the rate your current phase target implies.' }
  return { rate: 0, maintenance: false, max, why: 'No weight goal is set, so the check-in starts at maintenance.' }
}

/** Average daily calories across a week with some flexible days. */
export const weeklyAvg = (reg: Macros, flex?: Macros | null, n = 2) => flex ? (reg.calories * (7 - n) + flex.calories * n) / 7 : reg.calories

export const calorieFloor = () => S.profile?.intake?.sex === 'female' ? 1200 : 1500

export function targetsForRate(tdee: number, rate: number, u: Unit, base: Macros | null, bw: number, flexBase?: Macros | null, perWeek = 2): { targets: Macros; flex?: Macros; floored: boolean } {
  const floor = calorieFloor()
  let cal = tdee + rate * ENERGY(u) / 7
  // With flexible days, keep their extra calories and fit the regular days around the weekly average.
  const bump = flexBase && base ? flexBase.calories - base.calories : 0
  if (bump) cal -= bump * perWeek / 7
  const floored = cal < floor
  cal = Math.round(Math.max(cal, floor) / 10) * 10
  const lbs = u === 'lb' ? bw : bw * 2.2046226
  const protein = Math.round(base?.protein || lbs * 0.9)
  const pct = base?.calories && base.fat ? clamp(base.fat * 9 / base.calories, 0.2, 0.35) : 0.27
  let fat = Math.round(cal * pct / 9)
  let carbs = Math.round((cal - protein * 4 - fat * 9) / 4)
  if (carbs < 30) { carbs = 30; fat = Math.max(35, Math.round((cal - protein * 4 - carbs * 4) / 9)) }
  const targets = { calories: cal, protein, carbs, fat }
  if (!bump || !flexBase || !base) return { targets, floored }
  const fcal = Math.round((cal + bump) / 10) * 10, ffat = Math.max(fat, fat + Math.round(flexBase.fat - base.fat))
  return { targets, flex: { calories: fcal, protein, fat: ffat, carbs: Math.max(30, Math.round((fcal - protein * 4 - ffat * 9) / 4)) }, floored }
}

/** This week's calories against the plan's weekly budget, and flexible days used. */
export function weekBudget(monday: string) {
  const plan = S.plan
  let budget = 0, eaten = 0, flexUsed = 0, planned = 0
  const ph = phaseFor(plan, monday)
  for (let i = 0; i < 7; i++) {
    const d = addDays(monday, i), p = phaseFor(plan, d), doc = S.days.get(d)
    if (!p?.regular || (plan && d < plan.start)) continue
    planned++
    if (doc?.flex && p.flexTargets) flexUsed++
    eaten += doc ? totals(doc).calories : 0
  }
  const p0 = phaseFor(plan, plan && monday < plan.start ? plan.start : monday) ?? ph
  if (!p0?.regular || !planned) return null
  const n = Math.min(p0.flexPerWeek ?? 2, planned)
  budget = Math.round(p0.regular.calories * planned + (p0.flexTargets ? (p0.flexTargets.calories - p0.regular.calories) * n : 0))
  return { budget, eaten: Math.round(eaten), flexUsed, flexAllowed: p0.flexTargets ? n : 0 }
}

export function checkinDue(t = today()) {
  const last = nutriList().at(-1)
  if (last && dayDiff(t, last.day) < 7) return false
  return expenditure(t).conf !== 'none'
}

/* ====================== readiness ====================== */

export const SLEEP = ['', 'Under 5 h', '5–6 h', '6–7 h', '7–8 h', '8 h+']
export const ENERGY_L = ['', 'Drained', 'Low', 'Normal', 'Good', 'Fired up']
const PTS = [0, 10, 35, 60, 85, 100]

export function areasForDay(pd?: PlanDay | null) {
  const s = new Set<string>()
  for (const e of pd?.exercises ?? []) for (const a of areasFor(e.name)) s.add(a)
  return s
}

export function readinessScore(sleep: number, energy: number, sore: Record<string, 1 | 2>, pd?: PlanDay | null): { score: number; level: ReadyLevel; pain: string[] } {
  const rel = areasForDay(pd)
  let pen = 0
  const pain: string[] = []
  for (const [a, v] of Object.entries(sore)) {
    const r = rel.has(a)
    pen += v === 2 ? (r ? 25 : 8) : (r ? 10 : 3)
    if (v === 2 && r) pain.push(a)
  }
  const score = Math.round(clamp(0.45 * PTS[sleep] + 0.55 * PTS[energy] - pen, 0, 100))
  let level: ReadyLevel = score >= 70 ? 'green' : score >= 45 ? 'yellow' : 'red'
  if (pain.length && level === 'green') level = 'yellow'
  return { score, level, pain }
}

const areaName = (a: string) => AREAS.find(x => x[0] === a)?.[1].toLowerCase() ?? a
const loadDriven = (g: LiftGroup) => !!g.target && g.target.load > 0 && !g.target.repsMax
const isSingle = (g: LiftGroup) => !!g.target && g.target.sets * g.target.reps === 1

/** Change a freshly built session for how the athlete feels today. Returns the new session and a plain list of what changed. */
export function adjustWorkout(w: Workout, r: Readiness): { w: Workout; changes: string[] } {
  const out: Workout = structuredClone(w)
  const changes: string[] = []
  const u = w.unit
  out.ready = { score: r.score, level: r.level }
  const pain = Object.entries(r.sore).filter(([, v]) => v === 2).map(([a]) => a)
  for (const g of out.groups) {
    const main = isBarbell(g.name) && loadDriven(g)
    const work = () => g.sets.filter(s => s.type !== 'warmup')
    const hurt = areasFor(g.name).filter(a => pain.includes(a))
    if (hurt.length) {
      g.auto = 'You flagged ' + hurt.map(areaName).join(' and ') + ' pain. Stop or swap if it goes past mild (3/10).'
      changes.push(g.name + ': flagged for ' + hurt.map(areaName).join(' and ') + ' pain')
    }
    if (r.level === 'green') {
      if (isSingle(g) && r.score >= 80) g.auto = (g.auto ? g.auto + ' ' : '') + 'Green day: if the single is RPE 8 or easier, you can take one more at +' + (u === 'lb' ? 5 : 2.5) + ' ' + u + '.'
      continue
    }
    if (isSingle(g)) {
      if (r.level === 'red') {
        const before = g.sets[0]?.load ?? 0, after = roundLoad(before * 0.95, g.name, u)
        if (after < before) { g.sets = g.sets.map(s => s.type === 'warmup' ? s : { ...s, load: after }); changes.push(g.name + ' single: ' + before + ' → ' + after + ' ' + u + ', cap at RPE 8') }
        g.auto = (g.auto ? g.auto + ' ' : '') + 'Low readiness: cap the single at RPE 8.'
      } else g.auto = (g.auto ? g.auto + ' ' : '') + 'Cap the single at RPE 8.5 today.'
      continue
    }
    const ws = work()
    if (main && r.level === 'red') {
      const before = ws[0]?.load ?? 0, after = roundLoad(before * 0.95, g.name, u)
      if (after < before) g.sets = g.sets.map(s => s.type === 'warmup' ? s : { ...s, load: after })
      if (ws.length >= 3) g.sets.splice(g.sets.lastIndexOf(g.sets.filter(s => s.type !== 'warmup').at(-1)!), 1)
      changes.push(g.name + ': ' + ws.length + ' × ' + ws[0]?.reps + ' @ ' + before + ' → ' + work().length + ' × ' + ws[0]?.reps + ' @ ' + after + ' ' + u)
      g.auto = (g.auto ? g.auto + ' ' : '') + 'Low readiness: ' + work().length + ' × ' + ws[0]?.reps + ' at ' + after + ' ' + u + ' today.'
    } else if (ws.length >= 3) {
      g.sets.splice(g.sets.lastIndexOf(ws.at(-1)!), 1)
      changes.push(g.name + ': ' + ws.length + ' → ' + work().length + ' sets')
      if (main) g.auto = (g.auto ? g.auto + ' ' : '') + 'One set fewer today to match your readiness.'
    }
  }
  return { w: out, changes }
}

/** What to do after an RPE is logged mid-session. Returns new groups and a message, or nothing. */
export function autoregulate(w: Workout, i: number, j: number, rpe: number): { groups: LiftGroup[]; msg: string } | null {
  const groups = structuredClone(w.groups)
  const g = groups[i], s = g.sets[j], u = w.unit
  if (!s || s.type === 'warmup') return null
  const single = s.type === 'single' || isSingle(g)
  if (single && rpe >= 9.5) {
    const k = groups.findIndex((x, a) => a > i && exKey(x.name) === exKey(g.name) && x.sets.some(y => !y.done && y.type !== 'warmup'))
    if (k < 0) return null
    const before = groups[k].sets.find(y => !y.done && y.type !== 'warmup')!.load
    const after = roundLoad(before * 0.95, g.name, u)
    if (after >= before) return null
    groups[k].sets = groups[k].sets.map(y => y.done || y.type === 'warmup' ? y : { ...y, load: after })
    groups[k].auto = (groups[k].auto ? groups[k].auto + ' ' : '') + 'The single was RPE ' + rpe + ', so these dropped from ' + before + ' to ' + after + ' ' + u + '.'
    return { groups, msg: 'Single was RPE ' + rpe + ': back-offs now ' + after + ' ' + u }
  }
  if (single && rpe <= 8 && (w.ready?.level ?? 'green') === 'green') {
    const load = roundLoad(s.load + (u === 'lb' ? 5 : 2.5), g.name, u)
    if (g.offer || g.sets.filter(y => y.type === 'single').length > 1) return null
    g.offer = { load, reps: 1 }
    return { groups, msg: 'That moved well. One more single at ' + load + ' ' + u + ' is optional.' }
  }
  if (!single && rpe >= 9.5 && (loadDriven(g) || isBarbell(g.name))) {
    const rest = g.sets.map((y, b) => ({ y, b })).filter(({ y, b }) => b > j && !y.done && y.type !== 'warmup')
    if (!rest.length) return null
    const before = rest[0].y.load, after = roundLoad(before * 0.95, g.name, u)
    if (after >= before) return null
    for (const { b } of rest) g.sets[b] = { ...g.sets[b], load: after }
    g.auto = (g.auto ? g.auto + ' ' : '') + 'Set ' + (j + 1) + ' was RPE ' + rpe + ': the rest dropped to ' + after + ' ' + u + '.'
    return { groups, msg: 'Remaining sets dropped to ' + after + ' ' + u }
  }
  return null
}

/* ====================== pacing toward goals ====================== */

export interface Pace { now?: number; rate?: number; needed?: number; projected?: number; eta?: string; status: 'done' | 'on' | 'behind' | 'flat' | 'unknown'; text: string }

export function liftPace(lift: string, target: number, by: string | undefined, u: Unit = unit()): Pace {
  const keys = TRACKED.find(t => t.id === lift)?.keys ?? []
  const t = today()
  const all = bestByDay(history(), keys, u, 'e1rm')
  const pts = all.filter(p => p.d >= addDays(t, -56))
  const best = Math.max(0, ...bestByDay(history(), keys, u, 'single').map(p => p.v))
  if (best >= target) return { status: 'done', text: 'Reached with a ' + best + ' ' + u + ' single.' }
  if (pts.length < 3 || dayDiff(pts.at(-1)!.d, pts[0].d) < 14) return { status: 'unknown', text: 'Needs 3 sessions over at least 2 weeks to project.' }
  const f = fit(pts.map(p => ({ x: dayDiff(p.d, pts[0].d), y: p.v })))
  const now = round(f.at(dayDiff(pts.at(-1)!.d, pts[0].d)), 1)
  const rate = round(f.slope * 7, 1)
  if (!by || by <= t) return { now, rate, status: rate > 0.2 ? 'on' : 'flat', text: 'Trend ' + sign(rate) + ' ' + u + '/week.' }
  const weeks = dayDiff(by, t) / 7
  const needed = round((target - now) / weeks, 1)
  const projected = round(now + Math.max(0, rate) * weeks, 0)
  const eta = rate > 0.2 ? addDays(t, Math.ceil((target - now) / (rate / 7))) : undefined
  const status = projected >= target ? 'on' : rate <= 0.2 ? 'flat' : 'behind'
  const text = status === 'on' ? 'On pace: trend ' + sign(rate) + ' ' + u + '/week projects ' + projected + ' by ' + md(by) + '.'
    : rate < -0.2 ? 'Trending down (' + rate + ' ' + u + '/week over 8 weeks), common on a cut. It needs ' + sign(needed) + ' ' + u + '/week from here.'
    : status === 'flat' ? 'Holding steady. It needs ' + sign(needed) + ' ' + u + '/week from here.'
      : 'Behind: trend ' + sign(rate) + ' ' + u + '/week projects ' + projected + ' by ' + md(by) + ', ' + round(target - projected, 0) + ' short. Needs ' + sign(needed) + '/week' + (eta ? '; at this rate ' + md(eta) : '') + '.'
  return { now, rate, needed, projected, eta, status, text }
}

export function weightPace(goal: number, by: string | undefined, start: number | undefined, u: Unit = unit()): Pace {
  const now = avgSeries(u).at(-1)?.v
  const rate = weeklyRate(u)
  if (now == null) return { status: 'unknown', text: 'Log weigh-ins to project.' }
  const losing = (start ?? now) > goal
  if (losing ? now <= goal : now >= goal) return { now, status: 'done', text: 'Reached.' }
  if (rate == null) return { now, status: 'unknown', text: 'Needs 4 weigh-ins over 3 weeks to project.' }
  if (!by || !S.plan || by <= today()) return { now, rate, status: 'unknown', text: 'Trend ' + sign(rate) + ' ' + u + '/week.' }
  const weeks = Math.max(1, activeDays(S.plan, today(), by)) / 7
  const needed = round((goal - now) / weeks, 2)
  const projected = round(now + rate * weeks, 1)
  const ok = losing ? projected <= goal : projected >= goal
  const toward = losing ? rate < -0.05 : rate > 0.05
  return { now, rate, needed, projected, status: ok ? 'on' : toward ? 'behind' : 'flat', text: (ok ? 'On pace' : 'Behind') + ': trend ' + sign(rate) + ' ' + u + '/week projects ' + projected + ' by ' + md(by) + ' (counting only weeks with a calorie target). Needs ' + sign(needed) + '/week.' }
}
/** A weight goal with a band: inside it or not. */
export function holdPace(goal: number, band: number, u: Unit = unit()): Pace {
  const now = avgSeries(u).at(-1)?.v
  if (now == null) return { status: 'unknown', text: 'Log weigh-ins to see if you’re holding.' }
  const off = round(now - goal, 1), range = round(goal - band, 1) + '–' + round(goal + band, 1) + ' ' + u
  return Math.abs(off) <= band ? { now, status: 'on', text: 'Holding: your 7-day average is inside ' + range + '.' }
    : { now, status: 'behind', text: (off > 0 ? 'Above' : 'Below') + ' the ' + range + ' range. A few days outside is normal; if it lasts a week, adjust your calories.' }
}
const sign = (n: number) => (n > 0 ? '+' : '') + n
const md = (d: string) => Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10))

/* ====================== plateau watch ====================== */

export interface Stall { key: string; name: string; best: number; prevBest: number; sessions: number; signals: string[]; muscle?: Muscle }
export interface Watched { key: string; name: string; best?: number; sessions: number }

export function plateaus(u: Unit = unit()): { watched: Watched[]; stalls: Stall[] } {
  const plan = S.plan, t = today()
  if (!plan) return { watched: [], stalls: [] }
  const names = new Map<string, string>()
  for (const d of plan.days) for (const e of d.exercises) if ((e.load > 0 && !e.repsMax) || isBarbell(e.name)) { const k = exKey(e.name); if (!names.has(k)) names.set(k, e.name) }
  const hist = history().filter(h => h.day >= addDays(t, -42))
  const watched: Watched[] = [], stalls: Stall[] = []
  const rateBw = weeklyRate(u), bw = avgSeries(u).at(-1)?.v
  const sleeps = sortedDays().filter(d => d.day >= addDays(t, -14) && d.readiness).map(d => d.readiness!.sleep)
  for (const [key, name] of names) {
    const sess: { d: string; e: number; rpe?: number; ok?: boolean }[] = []
    for (const { day, w } of hist) {
      const gs = w.groups.filter(g => exKey(g.name) === key)
      if (!gs.length) continue
      let e = 0, rpe: number | undefined
      for (const g of gs) for (const s of g.sets) if (eligible(s)) { const v = e1rm({ load: convert(s.load, w.unit, u), reps: s.reps }); if (v > e) { e = v; rpe = s.rpe } }
      if (!e) continue
      const tg = gs.find(g => g.target && !isSingle(g)) ?? gs[0]
      sess.push({ d: day, e, rpe, ok: tg.target ? review(tg, w.unit, undefined).ok : undefined })
    }
    const recent = sess.filter(s => s.d >= addDays(t, -21)), older = sess.filter(s => s.d < addDays(t, -21))
    const best = sess.length ? Math.max(...sess.map(s => s.e)) : undefined
    watched.push({ key, name, best: best ? Math.round(best) : undefined, sessions: sess.length })
    if (recent.length < 2 || older.length < 2) continue
    const rb = Math.max(...recent.map(s => s.e)), ob = Math.max(...older.map(s => s.e))
    if (rb > ob * 1.005) continue
    const signals: string[] = []
    const rr = recent.flatMap(s => s.rpe ?? []), orr = older.flatMap(s => s.rpe ?? [])
    if (rr.length >= 2 && orr.length >= 2 && avg(rr) - avg(orr) >= 0.5) signals.push('Top sets feel harder: average RPE ' + round(avg(orr), 1) + ' → ' + round(avg(rr), 1) + '.')
    const missed = recent.filter(s => s.ok === false).length
    if (missed) signals.push('Missed the prescription in ' + missed + ' of the last ' + recent.length + ' sessions.')
    if (rateBw != null && bw && rateBw < -0.0075 * bw) signals.push('Losing ' + Math.abs(rateBw) + ' ' + u + '/week. Fast cuts often stall strength.')
    if (sleeps.length >= 3 && avg(sleeps) < 3.5) signals.push('Sleep has averaged under 7 hours on check-in days.')
    const cal = sortedDays().filter(d => d.day >= addDays(t, -14) && d.foodDone).map(d => totals(d).calories)
    const tg = phaseFor(plan, t)?.targets
    if (cal.length >= 4 && tg && avg(cal) < tg.calories * 0.9) signals.push('Eating about ' + Math.round(tg.calories - avg(cal)) + ' kcal under target on complete days.')
    const m = musclesFor(name)[0][0]
    if (m) {
      const v = (a: number, b: number) => volumeOf(history().filter(h => h.day >= addDays(t, -b) && h.day < addDays(t, -a)).map(h => ({ w: h.w }))).get(m) ?? 0
      const now = v(0, 21) / 3, before = v(21, 42) / 3
      if (before > 0 && now < before * 0.75) signals.push(cap(m) + ' volume fell from ' + round(before, 1) + ' to ' + round(now, 1) + ' sets a week.')
      if (before > 0 && now > before * 1.3) signals.push(cap(m) + ' volume rose from ' + round(before, 1) + ' to ' + round(now, 1) + ' sets a week; recovery may lag.')
    }
    if (!signals.length) signals.push('No obvious cause in the log. A small variation or a light week may help.')
    stalls.push({ key, name, best: Math.round(rb), prevBest: Math.round(ob), sessions: sess.length, signals, muscle: m })
  }
  return { watched, stalls }
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)

/* ====================== weekly volume ====================== */

export function volumeTargets(): Record<Muscle, [number, number]> { return { ...DEFAULT_VOLUME, ...(S.profile?.volume ?? {}) } as Record<Muscle, [number, number]> }

export function weekVolume(monday: string, weeks = 1) {
  const from = addDays(monday, -7 * (weeks - 1)), to = addDays(monday, 6)
  const v = volumeOf(history().filter(h => h.day >= from && h.day <= to).map(h => ({ w: h.w })))
  return MUSCLES.map(m => ({ m, sets: round((v.get(m) ?? 0) / weeks, 1), range: volumeTargets()[m] }))
}

/* ====================== consistency ====================== */

export interface WeekScore { score: number | null; parts: { label: string; value: number; weight: number; detail: string }[] }

export function weekScore(monday: string): WeekScore {
  const t = today(), plan = S.plan
  const last = addDays(monday, 6) < t ? addDays(monday, 6) : t
  const first = plan && plan.start > monday ? plan.start : monday
  if (first > last) return { score: null, parts: [] }
  // Today only counts once it's done, so an unfinished day never drags the score down.
  const all = Array.from({ length: dayDiff(last, first) + 1 }, (_, i) => addDays(first, i))
  const doc = (d: string) => S.days.get(d)
  const past = all.filter(d => d < t)
  const count = (ok: (d: string) => boolean) => { const n = all.filter(ok).length; return { n, of: past.length + (all.includes(t) && ok(t) ? 1 : 0) } }
  const days = all, docs = all.map(doc)
  const parts: WeekScore['parts'] = []
  const trainedOk = (d: string) => !!doc(d)?.workouts.length
  const planned = plan ? all.filter(d => planDayFor(plan, d) && (d < t || trainedOk(d))).length : 0
  const trained = all.filter(trainedOk).length
  void count
  if (planned) parts.push({ label: 'Training', value: Math.min(1, trained / planned), weight: 35, detail: trained + ' of ' + planned + ' sessions' })
  const mins = (d: string) => (doc(d)?.cardio ?? []).reduce((m, c) => m + c.seconds / 60, 0)
  const cw = cardioWeek(plan, monday).rows.filter(r => r.day >= first && (r.day < t || (r.day === t && mins(t) >= r.minutes)))
  const target = cw.reduce((n, r) => n + r.minutes, 0)
  const got = all.filter(d => d < t || cw.some(r => r.day === d)).reduce((n, d) => n + mins(d), 0)
  if (target) parts.push({ label: 'Cardio', value: Math.min(1, got / target), weight: 20, detail: Math.round(got) + ' of ' + target + ' min' })
  const complete = docs.filter(d => d?.foodDone).length
  const fe = past.length + (all.includes(t) && doc(t)?.foodDone ? 1 : 0)
  if (fe) parts.push({ label: 'Food logged', value: complete / fe, weight: 15, detail: complete + ' of ' + fe + ' days complete' })
  const hit = days.filter(d => { const doc = S.days.get(d), tg = phaseFor(plan, d)?.targets; return doc?.foodDone && tg?.protein && totals(doc).protein >= tg.protein * 0.95 }).length
  if (fe && days.some(d => phaseFor(plan, d)?.targets?.protein)) parts.push({ label: 'Protein', value: hit / fe, weight: 15, detail: hit + ' days at target' })
  if (plan?.steps) { const c = count(d => (doc(d)?.steps ?? 0) >= plan.steps! * 0.95); if (c.of) parts.push({ label: 'Steps', value: c.n / c.of, weight: 10, detail: c.n + ' of ' + c.of + ' days at ' + plan.steps.toLocaleString('en-US') }) }
  const wi = docs.filter(d => d?.checkin?.weight).length, wn = Math.min(past.length + (doc(t)?.checkin?.weight && all.includes(t) ? 1 : 0), 5)
  if (wn) parts.push({ label: 'Weigh-ins', value: Math.min(1, wi / wn), weight: 10, detail: wi + ' (aim for 5 a week)' })
  if (trained) { const r = docs.filter(d => d?.workouts.length && d.readiness).length; parts.push({ label: 'Readiness checks', value: r / trained, weight: 5, detail: r + ' of ' + trained + ' sessions' }) }
  const wsum = parts.reduce((n, p) => n + p.weight, 0)
  if (!wsum) return { score: null, parts: [] }
  return { score: Math.round(parts.reduce((n, p) => n + p.value * p.weight, 0) / wsum * 100), parts }
}

export function scoreHistory(n = 8) {
  const mon = mondayOf(today())
  return Array.from({ length: n }, (_, i) => { const m = addDays(mon, -7 * (n - 1 - i)); return { m, s: weekScore(m).score } })
}

/* ====================== test day ====================== */

const RPE_PCT: Record<string, number> = { '10': 1, '9.5': 0.978, '9': 0.955, '8.5': 0.939, '8': 0.922, '7.5': 0.907, '7': 0.892, '6.5': 0.878, '6': 0.863 }
export const impliedMax = (load: number, rpe: number) => load / (RPE_PCT[String(rpe)] ?? 0.92)

export interface TestOut {
  label: string; now?: number; projected?: number; attempts: [number, number, number]; goal?: number
  ladder: { load: number; reps: number }[]; windows: { from: string; to: string; title: string; text: string }[]
  gate: { status: 'early' | 'pending' | 'go' | 'caution' | 'nogo'; text: string }; latest?: { load: number; rpe: number; day: string; max: number }
}

export function testPlan(tp: TestPlan, u: Unit = unit()): TestOut {
  const tr = TRACKED.find(t => t.id === tp.lift) ?? TRACKED[0]
  const name = tr.label === 'Bench' ? 'Bench press' : tr.label === 'Squat' ? 'Back squat' : tr.label
  const t = today()
  const pace = liftPace(tr.id, tp.goal ?? 0, tp.date, u)
  const recentE = bestByDay(history(), tr.keys, u, 'e1rm').filter(p => p.d >= addDays(t, -28))
  const now = pace.now ?? (recentE.length ? Math.max(...recentE.map(p => p.v)) : undefined)
  const weeks = Math.max(0, dayDiff(tp.date, t) / 7)
  const projected = now != null ? round(Math.min(now * 1.06, now + Math.max(0, pace.rate ?? 0) * weeks), 0) : undefined
  // Latest single with an RPE, read as an estimated max.
  let latest: TestOut['latest']
  for (const { day, w } of history()) {
    if (day > tp.date || day < addDays(t, -28)) continue
    for (const g of w.groups) if (tr.keys.includes(exKey(g.name))) for (const s of g.sets) if (eligible(s) && s.reps === 1 && s.rpe != null) {
      const max = impliedMax(convert(s.load, w.unit, u), s.rpe)
      if (!latest || day > latest.day || (day === latest.day && max > latest.max)) latest = { load: round(convert(s.load, w.unit, u), 1), rpe: s.rpe, day, max: round(max, 0) }
    }
  }
  const base = projected ?? latest?.max ?? 0
  const r = (x: number) => roundLoad(x, name, u)
  const third = tp.goal && tp.goal <= base * 1.02 ? tp.goal : r(base)
  const attempts: [number, number, number] = [r(base * 0.91), r(base * 0.96), third]
  const lad: { load: number; reps: number }[] = []
  for (const [p, reps] of [[0.4, 5], [0.55, 3], [0.7, 2], [0.8, 1], [0.87, 1]] as [number, number][]) { const l = r(base * p); if (!lad.length || l > lad.at(-1)!.load) lad.push({ load: l, reps }) }
  const d = (n: number) => addDays(tp.date, n)
  const windows = [
    { from: d(-21), to: d(-15), title: 'Heavy single', text: 'Single at about ' + r(base * 0.93) + ' (93%), RPE 8. Normal back-offs.' },
    { from: d(-14), to: d(-8), title: 'Check-in single', text: 'Single at about ' + r(base * 0.96) + ' (96%), RPE 8.5–9. Drop one back-off set. This one decides the third attempt.' },
    { from: d(-7), to: d(-3), title: 'Opener', text: 'Opener single ' + attempts[0] + ' at RPE 8 or less, then 2 × 2 at ' + r(base * 0.8) + '. Halve accessories.' },
    { from: d(-2), to: d(-1), title: 'Rest', text: 'Off, or 3 × 3 at ' + r(base * 0.6) + ' to stay loose.' },
    { from: d(0), to: d(0), title: 'Test day', text: 'Warm up, then ' + attempts.join(' / ') + ' ' + u + '. Three to five minutes between attempts.' },
  ]
  let gate: TestOut['gate']
  const inCheck = latest && latest.day >= d(-14) && latest.day <= d(-7)
  if (t < d(-14)) gate = { status: 'early', text: 'The go/no-go single comes ' + md(d(-14)) + '–' + md(d(-8)) + '.' + (latest ? ' Your latest single (' + latest.load + ' at RPE ' + latest.rpe + ') reads as about ' + latest.max + ' ' + u + '.' : '') }
  else if (!inCheck) gate = { status: 'pending', text: 'Log a single with its RPE between ' + md(d(-14)) + ' and ' + md(d(-8)) + ' to set the third attempt.' }
  else if (!tp.goal || latest!.max >= tp.goal) gate = { status: 'go', text: latest!.load + ' at RPE ' + latest!.rpe + ' reads as about ' + latest!.max + '. Go: third attempt ' + (tp.goal ?? r(latest!.max)) + '.' }
  else if (latest!.max >= tp.goal * 0.98) gate = { status: 'caution', text: latest!.load + ' at RPE ' + latest!.rpe + ' reads as about ' + latest!.max + ', just under ' + tp.goal + '. Go for ' + r(latest!.max) + ' unless the opener flies.' }
  else gate = { status: 'nogo', text: latest!.load + ' at RPE ' + latest!.rpe + ' reads as about ' + latest!.max + '. No-go on ' + tp.goal + ': make the third a PR attempt at ' + r(latest!.max) + '.' }
  return { label: tr.label, now: now != null ? Math.round(now) : undefined, projected, attempts, goal: tp.goal, ladder: lad, windows, gate, latest }
}

/* ====================== block report numbers ====================== */

export function blockStats(from: string, to: string, u: Unit = unit()) {
  const plan = S.plan
  const days = sortedDays().filter(d => d.day >= from && d.day <= to)
  const hist = history().filter(h => h.day >= from && h.day <= to)
  const span = dayDiff(to, from) + 1, weeks = span / 7
  let planned = 0
  for (let d = from; d <= to; d = addDays(d, 1)) if (planDayFor(plan, d)) planned++
  const sets = hist.reduce((n, h) => n + h.w.groups.reduce((m, g) => m + g.sets.filter(s => isWork(s) && s.done !== false).length, 0), 0)
  const lifts = TRACKED.map(tr => {
    const e = bestByDay(hist, tr.keys, u, 'e1rm')
    const singles = bestByDay(history(), tr.keys, u, 'single').filter(p => p.d >= from && p.d <= to)
    if (!e.length) return null
    const early = e.filter(p => p.d < addDays(from, 14)), late = e.filter(p => p.d > addDays(to, -14))
    return { lift: tr.label, startE: early.length ? Math.round(Math.max(...early.map(p => p.v))) : undefined, endE: late.length ? Math.round(Math.max(...late.map(p => p.v))) : undefined, bestE: Math.round(Math.max(...e.map(p => p.v))), bestSingle: singles.length ? Math.max(...singles.map(p => p.v)) : undefined }
  }).filter(Boolean)
  let prs = 0
  for (const h of hist) prs += findPRs(h.w, h.day, history(), u).length
  const w = days.filter(d => d.checkin?.weight).map(d => convert(d.checkin!.weight!, d.checkin!.unit, u))
  const waist = days.filter(d => d.checkin?.waist != null).map(d => d.checkin!.waist!)
  const food = days.filter(d => d.foodDone)
  const pHit = food.filter(d => { const tg = phaseFor(plan, d.day)?.targets; return tg?.protein && totals(d).protein >= tg.protein * 0.95 }).length
  let cardioTarget = 0, cardioInPlan = 0
  const cmin = (d: string) => (S.days.get(d)?.cardio ?? []).reduce((m, c) => m + c.seconds / 60, 0)
  for (let m = mondayOf(from); m <= to; m = addDays(m, 7)) {
    const rows = cardioWeek(plan, m).rows.filter(r => r.day >= from && r.day <= to)
    if (!rows.length) continue
    cardioTarget += rows.reduce((n, r) => n + r.minutes, 0)
    for (let i = 0; i < 7; i++) { const d = addDays(m, i); if (d >= from && d <= to) cardioInPlan += cmin(d) }
  }
  const cardio = days.reduce((n, d) => n + d.cardio.reduce((m, c) => m + c.seconds / 60, 0), 0)
  const ready = days.filter(d => d.readiness)
  const vol = volumeOf(hist.map(h => ({ w: h.w })))
  const vt = volumeTargets()
  const volume = MUSCLES.map(m => ({ m, perWeek: round((vol.get(m) ?? 0) / weeks, 1), range: vt[m] }))
  const scores: number[] = []
  for (let m = mondayOf(from); m <= to; m = addDays(m, 7)) { const s = weekScore(m).score; if (s != null) scores.push(s) }
  return {
    from, to, weeks: round(weeks, 1), sessions: hist.length, planned, sets, setsPerWeek: round(sets / weeks, 1), prs, lifts,
    weight: w.length >= 2 ? { start: round(avg(w.slice(0, 3)), 1), end: round(avg(w.slice(-3)), 1), unit: u } : null,
    waist: waist.length >= 2 ? { start: waist[0], end: waist.at(-1)! } : null,
    food: { complete: food.length, days: span, avgCalories: food.length ? Math.round(avg(food.map(d => totals(d).calories))) : null, avgProtein: food.length ? Math.round(avg(food.map(d => totals(d).protein))) : null, proteinDays: pHit },
    cardio: { minutes: Math.round(cardio), target: cardioTarget, inPlan: Math.round(cardioInPlan) },
    readiness: ready.length ? { checks: ready.length, avgScore: Math.round(avg(ready.map(d => d.readiness!.score))) } : null,
    under: volume.filter(v => v.perWeek < v.range[0]).map(v => v.m + ' ' + v.perWeek + '/wk'),
    over: volume.filter(v => v.perWeek > v.range[1]).map(v => v.m + ' ' + v.perWeek + '/wk'),
    consistency: scores.length ? Math.round(avg(scores)) : null,
  }
}
export type BlockStats = ReturnType<typeof blockStats>

/* ====================== close my macros ====================== */

export interface Combo { items: { name: string; k: number; m: Macros; preset?: string }[]; total: Macros; left: Macros }

export function macroOptions() {
  const out = new Map<string, { name: string; m: Macros; preset?: string }>()
  for (const p of S.presets?.meals ?? []) out.set(p.name.toLowerCase(), { name: p.name, m: { calories: p.calories, protein: p.protein, carbs: p.carbs, fat: p.fat }, preset: p.id })
  for (const d of sortedDays().reverse().slice(0, 30)) for (const m of d.meals) if (!out.has(m.name.toLowerCase()) && m.calories > 30) out.set(m.name.toLowerCase(), { name: m.name, m: { calories: m.calories, protein: m.protein, carbs: m.carbs, fat: m.fat } })
  return [...out.values()].slice(0, 40)
}

export function macroCombos(rem: Macros, opts = macroOptions()): Combo[] {
  const scale = (m: Macros, k: number): Macros => ({ calories: m.calories * k, protein: m.protein * k, carbs: m.carbs * k, fat: m.fat * k })
  const add = (a: Macros, b: Macros): Macros => ({ calories: a.calories + b.calories, protein: a.protein + b.protein, carbs: a.carbs + b.carbs, fat: a.fat + b.fat })
  const score = (t: Macros) => 12 * Math.max(0, rem.protein - t.protein) + 3 * Math.max(0, t.calories - rem.calories) + 0.6 * Math.max(0, rem.calories - t.calories) + 9 * Math.max(0, t.fat - Math.max(rem.fat, 0) - 5) + 2 * Math.max(0, t.carbs - Math.max(rem.carbs, 0) - 10)
  const ks = [0.5, 1, 1.5, 2]
  const stem = (n: string) => n.toLowerCase().replace(/\(.*?\)/g, '').split(/\s+/).slice(0, 2).join(' ')
  const cands: { s: number; c: Combo }[] = []
  const push = (items: Combo['items']) => { const total = items.reduce((a, i) => add(a, i.m), { calories: 0, protein: 0, carbs: 0, fat: 0 }); if (total.calories > rem.calories + 120) return; cands.push({ s: score(total), c: { items, total, left: { calories: rem.calories - total.calories, protein: rem.protein - total.protein, carbs: rem.carbs - total.carbs, fat: rem.fat - total.fat } } }) }
  for (const o of opts) for (const k of ks) push([{ name: o.name, k, m: scale(o.m, k), preset: o.preset }])
  for (let a = 0; a < opts.length; a++) for (let b = a + 1; b < opts.length; b++) for (const ka of [0.5, 1, 1.5]) for (const kb of [0.5, 1, 1.5]) push([{ name: opts[a].name, k: ka, m: scale(opts[a].m, ka), preset: opts[a].preset }, { name: opts[b].name, k: kb, m: scale(opts[b].m, kb), preset: opts[b].preset }])
  cands.sort((x, y) => x.s - y.s)
  // Prefer variety: each pick should bring in something the earlier picks don't have.
  const out: Combo[] = [], used = new Set<string>()
  for (const strict of [true, false]) for (const { c } of cands) {
    if (out.length >= 3) break
    const stems = c.items.map(i => stem(i.name))
    if (out.some(o => o.items.map(i => stem(i.name)).sort().join('+') === [...stems].sort().join('+'))) continue
    if (strict && stems.some(s => used.has(s))) continue
    out.push(c); stems.forEach(s => used.add(s))
  }
  return out
}
