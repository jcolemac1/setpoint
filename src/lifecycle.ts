/**
 * A plan's life: the setpoint, progress against what's realistic, the checkpoint, holding there, the next setpoint.
 */
import type { Goal, Plan, PlanRecord } from './types'
import { S, col, emit, history, savePlan, today, unit, write } from './store'
import { latestWeight } from './stats'
import { bestByDay, TRACKED } from './progression'
import { expenditure, holdPace, liftPace, weightPace, type Pace } from './insights'
import { macrosFor, tdeeOf, trackOf, type Milestone, type Model } from './goals'
import { mergeUpdate, type PlanUpdate } from './update'
import { addDays, dayDiff, round, uid } from './util'
import { convert } from './units'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any

/** Heaviest single so far, from where the plan picked the lift up. An easy week never drags it down. */
export function pathOf(m: Model): { d: string; v: number }[] | undefined {
  if (m.kind !== 'lift' || m.measure !== 'single') return undefined
  const keys = TRACKED.find(t => t.id === m.lift)?.keys ?? [m.name.toLowerCase()]
  const out = [{ d: m.start, v: m.startV }]
  for (const p of bestByDay(history(), keys, m.unit, 'single')) if (p.d >= m.start) out.push({ d: p.d, v: Math.max(out.at(-1)!.v, p.v) })
  if (out.at(-1)!.d < today()) out.push({ d: today(), v: out.at(-1)!.v })
  return out
}

/** The current value for a model: the 7-day average weight, the heaviest single so far, or the best estimated max for the lift in the last three weeks. */
export function currentFor(m: Model): number | undefined {
  const path = pathOf(m)
  if (path) return path.at(-1)!.v
  if (m.kind === 'weight') {
    const v = latestWeight(m.unit).avg?.v
    return v
  }
  const keys = TRACKED.find(t => t.id === m.lift)?.keys ?? [m.name.toLowerCase()]
  const pts = bestByDay(history(), keys, m.unit, 'e1rm').filter(p => p.d >= addDays(today(), -21))
  return pts.length ? Math.max(...pts.map(p => p.v)) : undefined
}

export type PlanState =
  | { kind: 'none' }
  | { kind: 'active'; plan: Plan; week: number; weeks: number; daysLeft: number; track?: ReturnType<typeof trackOf>; tracks: { m: Model; track: ReturnType<typeof trackOf> }[]; next?: Milestone }
  | { kind: 'complete'; plan: Plan; reached: boolean; change?: number; weeks: number }
  | { kind: 'maintain'; plan: Plan; weeks: number; current?: number; inRange?: boolean; ready: boolean }

/** Plans made before the Goal Studio still get a band: built from their weight goal's start, target and date. */
export function modelOf(p: Plan): Model | undefined {
  if (p.studio?.model) return p.studio.model
  const g = p.goals.find(x => x.metric === 'weight' && x.start != null && x.by)
  if (!g) return undefined
  const weeks = Math.max(1, dayDiff(g.by!, p.start) / 7)
  return { kind: 'weight', start: p.start, startW: g.start!, perWeek: round((g.target - g.start!) / weeks, 2), target: g.target, unit: p.unit }
}

/** Where the current plan stands. A plan is complete when its end date passes or its goal is reached. */
export function planState(t = today()): PlanState {
  const p = S.plan
  if (!p) return { kind: 'none' }
  const weeks = Math.max(1, Math.round(dayDiff(p.end, p.start) / 7))
  if (p.mode === 'maintain') {
    const sp = p.setpoint
    const current = latestWeight(unit()).avg?.v
    const inRange = sp && current != null ? Math.abs(current - sp.weight) <= sp.band : undefined
    return { kind: 'maintain', plan: p, weeks: Math.max(0, Math.floor(dayDiff(t, p.start) / 7)), current, inRange, ready: dayDiff(t, p.start) >= 14 }
  }
  const m = modelOf(p)
  // A plan that follows several lifts is done when all of them are.
  const tracks = (m ? [m, ...(p.studio?.also ?? [])] : []).map(x => ({ m: x, track: trackOf(x, t, currentFor(x)) }))
  const track = tracks[0]?.track, reached = tracks.length > 0 && tracks.every(x => x.track.track === 'done')
  if (t > p.end || reached) return { kind: 'complete', plan: p, reached, change: track?.change, weeks }
  const week = Math.min(weeks, Math.floor(Math.max(0, dayDiff(t, p.start)) / 7) + 1)
  const next = p.studio?.milestones.find(x => x.day >= t)
  return { kind: 'active', plan: p, week, weeks, daysLeft: Math.max(0, dayDiff(p.end, t)), track, tracks, next }
}

/** A plan that holds body weight while something else moves: the target, the room either side, and where the 7-day average sits. */
export function holdOf(p: Plan) {
  const g = p.goals.find(x => x.metric === 'weight' && x.band)
  if (!g) return undefined
  const u = unit(), weight = round(convert(g.target, p.unit, u), 1), band = round(convert(g.band!, p.unit, u), 1)
  const current = latestWeight(u).avg?.v
  return { weight, band, current, inRange: current != null ? Math.abs(current - weight) <= band : undefined }
}

/** How a goal is going, in one line. A lift the plan is following gets the plan's own answer, so no two screens disagree. */
export function goalPace(g: Goal, plan: Plan, u = unit()): Pace | undefined {
  const c = (v: number) => convert(v, plan.unit, u)
  if (g.metric === 'weight') return g.band ? holdPace(c(g.target), c(g.band), u) : weightPace(c(g.target), g.by, g.start != null ? c(g.start) : undefined, u)
  if (g.metric !== 'lift') return undefined
  const st = planState()
  const own = st.kind === 'active' ? st.tracks.find(x => x.m.kind === 'lift' && x.m.measure === 'single' && x.m.lift === g.lift && x.m.target === g.target)?.track : undefined
  if (!own) return liftPace(g.lift || '', c(g.target), g.by, u)
  return { status: own.track === 'done' ? 'done' : own.track === 'early' ? 'unknown' : own.track === 'behind' || own.track === 'wrong-way' ? 'behind' : 'on', text: own.text }
}

export function resultOf(p: Plan): PlanRecord['result'] {
  const u = unit()
  const w = [...S.days.values()].filter(d => d.day >= p.start && d.day <= today() && d.checkin?.weight).sort((a, b) => a.day < b.day ? -1 : 1)
  // The same starting weight the plan card counts from, else the first weigh-in.
  const wm = modelOf(p)
  const startW = wm?.kind === 'weight' ? wm.startW : w[0] ? round(convert(w[0].checkin!.weight!, w[0].checkin!.unit, u), 1) : undefined
  const endW = latestWeight(u).avg?.v
  const sessions = [...S.days.values()].filter(d => d.day >= p.start && d.day <= today()).reduce((n, d) => n + d.workouts.length, 0)
  const m = p.studio?.model
  return {
    startW, endW, change: startW != null && endW != null ? round(endW - startW, 1) : undefined, sessions,
    ...(m?.kind === 'lift' ? { liftStart: m.startV, liftEnd: currentFor(m) } : {}),
    ...(p.studio?.also?.length ? { lifts: [m!, ...p.studio.also].flatMap(x => x.kind === 'lift' ? [{ name: x.name, start: x.startV, end: currentFor(x) ?? x.startV }] : []) } : {}),
  }
}

/** Keep the plan that's ending, with what it achieved. */
export async function archivePlan(outcome: PlanRecord['outcome']) {
  const p = S.plan
  if (!p) return undefined
  const id = p.id || uid()
  const rec: PlanRecord = { kind: 'planRecord', id, plan: { ...p, id }, ended: today(), outcome, result: resultOf(p), at: Date.now() }
  await write('pl-' + id, rec)
  return id
}

export async function loadPlanRecords(): Promise<PlanRecord[]> {
  try {
    const s = await col().where('kind', '==', 'planRecord').get()
    return s.docs.map((d: Any) => d.data() as PlanRecord).sort((a: PlanRecord, b: PlanRecord) => b.at - a.at)
  } catch { return [] }
}

/** Replace the current plan, keeping the old one in history. */
export async function adoptPlan(next: Plan, outcome: PlanRecord['outcome'] = 'switched') {
  if (S.plan) await archivePlan(planState().kind === 'complete' ? 'completed' : S.plan.mode === 'maintain' ? 'maintenance-ended' : outcome)
  await savePlan({ ...next, id: next.id || uid() })
  emit()
}

/** Apply an update pasted from a chat. The plan as it was goes into history; the returned function puts everything back. */
export async function applyUpdate(x: PlanUpdate): Promise<() => void> {
  const prev = S.plan
  if (!prev) throw new Error('Set up a plan first, then paste the update.')
  // Pasting the same update again corrects it in place instead of filing a second copy.
  const kept = prev.name === x.title ? undefined : await archivePlan(prev.mode === 'maintain' ? 'maintenance-ended' : 'switched')
  await savePlan({ ...mergeUpdate(prev, x), id: kept || !prev.id ? uid() : prev.id })
  return () => { savePlan(prev); if (kept) write('pl-' + kept, null) }
}

/** Maintenance calories: measured from food and weigh-ins when there are enough, otherwise estimated. */
export function maintenanceCalories(): { calories?: number; how: string } {
  const e = expenditure()
  if (e.conf !== 'none' && e.tdee) return { calories: e.tdee, how: 'measured from your last ' + e.days + ' logged days and ' + e.weighIns + ' weigh-ins' }
  const i = S.profile?.intake, w = latestWeight(unit()).avg?.v ?? i?.weight
  const t = i && w ? tdeeOf({ ...i, weight: w }, unit()) : undefined
  return { calories: t ? Math.round(t / 10) * 10 : undefined, how: 'estimated from your size and training days; it sharpens as you log' }
}

/** Hold the new weight: same training, calories at maintenance, a band either side that still counts as holding. */
export async function startMaintenance(weeks = 4) {
  const p = S.plan
  if (!p) return
  const u = unit()
  const w = latestWeight(u).avg?.v ?? S.profile?.intake?.weight
  const mc = maintenanceCalories()
  const t = today()
  const band = u === 'lb' ? Math.max(2, round((w ?? 180) * 0.012, 0)) : Math.max(1, round((w ?? 80) * 0.012, 1))
  const next: Plan = {
    ...p, id: uid(), mode: 'maintain', name: 'Holding ' + (w != null ? round(w, 0) + ' ' + u : 'steady'), start: t, end: addDays(t, weeks * 7),
    phases: [{ start: t, title: 'Maintenance', targets: mc.calories && w ? macrosFor(mc.calories, w, w, u) : null, note: 'Calories ' + mc.how + '.' }],
    adjust: [], studio: undefined, goals: p.goals.filter(g => g.metric === 'lift'),
    setpoint: w != null ? { weight: round(w, 1), band, since: t } : undefined,
  }
  await adoptPlan(next, 'completed')
}
